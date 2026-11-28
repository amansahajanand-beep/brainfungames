// App data (users, settings, activity log, saved reports) + password hashing + signed tokens.
// Two storage backends behind one interface:
//   postgres  when a database is configured (PG_* / DATABASE_URL): tables in db/schema.sql. On the first start the
//             existing data/db.json is imported once.
//   json      otherwise: the original data/db.json file, so the app still runs with no database at all.
// Reads are synchronous (users and settings are kept in memory); writes return promises and must be awaited.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------------- secret, sealing, passwords, tokens (the secret stays in a file, never in the database) ---------------- */
let SECRET;
if (process.env.TOKEN_SECRET) SECRET = process.env.TOKEN_SECRET;
else if (fs.existsSync(SECRET_FILE)) SECRET = fs.readFileSync(SECRET_FILE, 'utf8');
else { SECRET = crypto.randomBytes(48).toString('hex'); fs.writeFileSync(SECRET_FILE, SECRET); }

// Encrypt secrets (the Google refresh token) at rest with AES-256-GCM, keyed from the server secret.
const SEAL_KEY = crypto.scryptSync(SECRET, 'adsense-hub-seal-v1', 32);
function seal(text) {
  if (!text) return null;
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}
function unseal(s) {
  if (!s) return null;
  try {
    const [, iv, tag, enc] = s.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, Buffer.from(iv, 'base64')); d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
  } catch { return null; }
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return salt.toString('hex') + ':' + h.toString('hex');
}
function verifyPassword(pw, stored) {
  const [s, h] = stored.split(':');
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}
const b64 = (b) => Buffer.from(b).toString('base64url');
function signToken(payload, ttlSec = 12 * 3600) {
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifyToken(tok) {
  if (typeof tok !== 'string') return null;
  const [body, sig] = tok.split('.');
  if (!body || !sig) return null;
  const exp = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(exp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch { return null; }
}

/* ---------------- JSON-file backend ---------------- */
function createJsonBackend() {
  let db = { users: [], audit: [], settings: {}, savedReports: [] };
  if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  db.settings = db.settings || {}; db.audit = db.audit || []; db.savedReports = db.savedReports || [];
  const save = () => { const tmp = DB_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db, null, 2)); fs.renameSync(tmp, DB_FILE); };
  return {
    name: 'json',
    snapshot: () => db,
    users: {
      all: () => db.users,
      byId: (id) => db.users.find((u) => u.id === id),
      byName: (n) => db.users.find((u) => u.username.toLowerCase() === String(n).toLowerCase()),
      async add(u) { db.users.push(u); save(); return u; },
      async update() { save(); },
      async touchLogin() { save(); },
      async remove(id) { db.users = db.users.filter((u) => u.id !== id); db.savedReports = db.savedReports.filter((r) => r.userId !== id); save(); },
    },
    audit(userId, action, detail) {
      db.audit.push({ t: new Date().toISOString(), userId, action, detail });
      if (db.audit.length > 2000) db.audit.splice(0, db.audit.length - 2000);
      save();
    },
    async recentAudit(n) {
      const names = Object.fromEntries(db.users.map((u) => [u.id, u.username]));
      return db.audit.slice(-n).reverse().map((e) => ({ ...e, user: names[e.userId] || '(deleted)' }));
    },
    settings: { get: () => db.settings, async set(key, val) { if (val == null) delete db.settings[key]; else db.settings[key] = val; save(); } },
    savedReports: {
      async list(userId) { return db.savedReports.filter((r) => r.userId === userId).map(({ id, name, config, createdAt }) => ({ id, name, config, createdAt })); },
      async add(userId, name, config) {
        let r = db.savedReports.find((x) => x.userId === userId && x.name === name);
        if (r) r.config = config; else { r = { id: crypto.randomUUID(), userId, name, config, createdAt: new Date().toISOString() }; db.savedReports.push(r); }
        save(); return { id: r.id, name: r.name, config: r.config, createdAt: r.createdAt };
      },
      async remove(userId, id) { const n = db.savedReports.length; db.savedReports = db.savedReports.filter((r) => !(r.id === id && r.userId === userId)); save(); return db.savedReports.length < n; },
    },
  };
}

/* ---------------- facade ---------------- */
const json = createJsonBackend();
let backend = json;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Call once at start-up. With a database configured it must be reachable (a half-working setup that quietly falls back to
// the old file would hide data problems); without one, the JSON file is used.
async function init() {
  const dbm = require('./db');
  if (!dbm.configured() && !dbm.isReady()) return { backend: 'json' };
  const tries = parseInt(process.env.PG_BOOT_RETRIES || '5', 10) || 1;
  let ok = false;
  for (let i = 0; i < tries && !ok; i++) { ok = await dbm.init(); if (!ok && i < tries - 1) await sleep(3000); }
  if (!ok) throw new Error('PostgreSQL is configured but not reachable: ' + (dbm.status().error || 'unknown error') + '. Check the PG_* settings in backend/.env.');
  const pg = await require('./store-pg').create({ json: json.snapshot() });
  backend = pg;
  return { backend: 'postgres', imported: pg.imported };
}

module.exports = {
  init,
  backendName: () => backend.name,
  users: {
    all: () => backend.users.all(), byId: (id) => backend.users.byId(id), byName: (n) => backend.users.byName(n),
    add: (u) => backend.users.add(u), update: (u) => backend.users.update(u), touchLogin: (u) => backend.users.touchLogin(u), remove: (id) => backend.users.remove(id),
  },
  audit: (...a) => { try { const r = backend.audit(...a); if (r && r.catch) r.catch((e) => console.warn('audit log failed:', e.message)); } catch (e) { console.warn('audit log failed:', e.message); } },
  recentAudit: (n) => backend.recentAudit(n),
  // returns the write's promise; a failure is logged even when the caller does not wait for it
  settings: { get: () => backend.settings.get(), set: (k, v) => { const p = Promise.resolve(backend.settings.set(k, v)); p.catch((e) => console.warn('saving settings failed:', e.message)); return p; } },
  savedReports: { list: (u) => backend.savedReports.list(u), add: (u, n, c) => backend.savedReports.add(u, n, c), remove: (u, id) => backend.savedReports.remove(u, id) },
  seal, unseal, hashPassword, verifyPassword, signToken, verifyToken,
};
