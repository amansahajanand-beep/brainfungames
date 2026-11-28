// Tiny JSON-file store + password hashing + signed tokens (no native deps)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');
fs.mkdirSync(DATA_DIR, { recursive: true });

let db = { users: [], audit: [], settings: {} };
if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
db.settings = db.settings || {};
db.apps = db.apps || [];
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

let SECRET;
if (process.env.TOKEN_SECRET) SECRET = process.env.TOKEN_SECRET;
else if (fs.existsSync(SECRET_FILE)) SECRET = fs.readFileSync(SECRET_FILE, 'utf8');
else { SECRET = crypto.randomBytes(48).toString('hex'); fs.writeFileSync(SECRET_FILE, SECRET); }

// Encrypt secrets (OAuth client secret / refresh token) at rest with AES-256-GCM, keyed from the server secret.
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
const settings = { get: () => db.settings, set(key, val) { if (val == null) delete db.settings[key]; else db.settings[key] = val; save(); } };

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

const users = {
  all: () => db.users,
  byId: (id) => db.users.find((u) => u.id === id),
  byName: (n) => db.users.find((u) => u.username.toLowerCase() === String(n).toLowerCase()),
  add(u) { db.users.push(u); save(); return u; },
  remove(id) { db.users = db.users.filter((u) => u.id !== id); save(); },
  save,
};
const apps = {
  all: () => db.apps,
  byId: (id) => db.apps.find((a) => a.id === id),
  add(a) { db.apps.push(a); save(); return a; },
  remove(id) { db.apps = db.apps.filter((a) => a.id !== id); save(); },
  save,
};
function audit(userId, action, detail) {
  db.audit.push({ t: new Date().toISOString(), userId, action, detail });
  if (db.audit.length > 2000) db.audit.splice(0, db.audit.length - 2000);
  save();
}

module.exports = { users, apps, audit, settings, seal, unseal, hashPassword, verifyPassword, signToken, verifyToken, getAudit: () => db.audit };
