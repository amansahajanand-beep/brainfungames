// PostgreSQL backend for users, settings, the activity log and saved reports (tables in db/schema.sql, groups A and B).
// Users and settings are also kept in memory and refreshed every 30 seconds, so permission checks stay synchronous and
// fast; every change is written to the database first (writes are awaited), the memory copy follows.
const crypto = require('crypto');
const db = require('./db');
const wh = require('./warehouse');

const log = (...a) => console.log('[store]', ...a);
const iso = (v) => (v ? new Date(v).toISOString() : null);

async function activeAccountId() { // the stored account the dashboard is reading (demo or the connected AdSense account)
  const pid = require('./adsense').publisherId();
  return (await wh.ensureAccount({ publisherId: pid, isDemo: pid === 'demo', displayName: pid === 'demo' ? 'Demo data' : null })).id;
}
// a granted site domain -> its sites row: the active account's if it has one, else any account's, else created in the active account
async function resolveSiteIds(domains) {
  const list = [...new Set(domains)]; if (!list.length) return [];
  const active = await activeAccountId(), out = new Map();
  const rows = (await db.query(`SELECT id, account_id, domain FROM sites WHERE domain IN (${list.map((_, i) => '$' + (i + 1)).join(',')})`, list)).rows;
  for (const r of rows) if (!out.has(r.domain) || r.account_id === active) out.set(r.domain, r.id);
  const missing = list.filter((d) => !out.has(d));
  if (missing.length) { const made = await wh.siteIds(active, missing); missing.forEach((d) => out.set(d, made.get(d))); }
  return list.map((d) => out.get(d));
}

function rowToUser(r, g) {
  const admin = r.role === 'admin';
  return {
    id: r.id, username: r.username, name: r.display_name, role: r.role, active: !!r.is_active, passwordHash: r.password_hash,
    permissions: admin ? null : {
      metrics: r.all_metrics ? '*' : (g.metrics || []), dimensions: r.all_dimensions ? '*' : (g.dimensions || []), sites: r.all_sites ? '*' : (g.sites || []),
      maxDays: r.max_days == null ? null : Number(r.max_days), canExport: !!r.can_export, canManageUsers: !!r.can_manage_users, maxUsers: Number(r.max_team_size) || 10,
    },
    createdBy: r.created_by || undefined, createdAt: iso(r.created_at), lastLogin: iso(r.last_login_at) || undefined,
  };
}
function userToRow(u) {
  const p = u.permissions, admin = u.role === 'admin';
  return [u.id, u.username, u.name, u.role, u.passwordHash, u.active !== false, u.createdBy || null,
    admin || p.metrics === '*', admin || p.dimensions === '*', admin || p.sites === '*', admin || !p.maxDays ? null : p.maxDays,
    admin || !!p.canExport, u.role === 'subadmin' && !!(p && p.canManageUsers), (p && p.maxUsers) || 10, u.lastLogin || null, u.createdAt || new Date().toISOString()];
}
const INSERT_USER = 'INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_by, all_metrics, all_dimensions, all_sites, max_days, can_export, can_manage_users, max_team_size, last_login_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)';
const UPDATE_USER = 'UPDATE users SET username=$2, display_name=$3, role=$4, password_hash=$5, is_active=$6, created_by=$7, all_metrics=$8, all_dimensions=$9, all_sites=$10, max_days=$11, can_export=$12, can_manage_users=$13, max_team_size=$14, last_login_at=$15, updated_at=now() WHERE id=$1';

async function writeGrants(c, u, siteIds) {
  const p = u.permissions; if (u.role === 'admin' || !p) return;
  for (const [table, col, list] of [['user_metric_grants', 'metric_id', p.metrics], ['user_dimension_grants', 'dimension_id', p.dimensions], ['user_site_grants', 'site_id', p.sites === '*' ? [] : siteIds]]) {
    if (list === '*' || !list.length) continue;
    for (const v of [...new Set(list)]) await c.query(`INSERT INTO ${table} (user_id, ${col}) VALUES ($1, $2)`, [u.id, v]);
  }
}

async function create({ json }) {
  let users = [], settings = {}, queue = Promise.resolve(), auditCount = 0;
  const chain = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; }; // keeps settings/audit writes in order

  async function load() {
    const rows = (await db.query('SELECT * FROM users ORDER BY created_at, username')).rows;
    const grants = {};
    const add = (uid, key, v) => { ((grants[uid] ||= {})[key] ||= []).push(v); };
    (await db.query('SELECT user_id, metric_id FROM user_metric_grants')).rows.forEach((g) => add(g.user_id, 'metrics', g.metric_id));
    (await db.query('SELECT user_id, dimension_id FROM user_dimension_grants')).rows.forEach((g) => add(g.user_id, 'dimensions', g.dimension_id));
    (await db.query('SELECT g.user_id, s.domain FROM user_site_grants g JOIN sites s ON s.id = g.site_id')).rows.forEach((g) => add(g.user_id, 'sites', g.domain));
    users = rows.map((r) => rowToUser(r, grants[r.id] || {}));
    settings = Object.fromEntries((await db.query('SELECT key, value FROM app_settings')).rows.map((r) => [r.key, r.value]));
  }
  const byId = (id) => users.find((u) => u.id === id);

  const backend = {
    name: 'postgres', imported: null,
    users: {
      all: () => users,
      byId,
      byName: (n) => users.find((u) => u.username.toLowerCase() === String(n).toLowerCase()),
      async add(u) {
        const siteIds = u.permissions && u.permissions.sites !== '*' ? await resolveSiteIds(u.permissions.sites || []) : [];
        await db.tx(async (c) => { await c.query(INSERT_USER, userToRow(u)); await writeGrants(c, u, siteIds); });
        users.push(u); return u;
      },
      async update(u) {
        const siteIds = u.permissions && u.permissions.sites !== '*' ? await resolveSiteIds(u.permissions.sites || []) : [];
        await db.tx(async (c) => {
          await c.query(UPDATE_USER, userToRow(u));
          for (const t of ['user_metric_grants', 'user_dimension_grants', 'user_site_grants']) await c.query(`DELETE FROM ${t} WHERE user_id = $1`, [u.id]);
          await writeGrants(c, u, siteIds);
        });
        if (!byId(u.id)) users.push(u);
      },
      async touchLogin(u) { await db.query('UPDATE users SET last_login_at = $2 WHERE id = $1', [u.id, u.lastLogin || new Date().toISOString()]); },
      async remove(id) {
        await db.query('DELETE FROM users WHERE created_by = $1', [id]); // a manager's team goes with them (also the database rule; stated here so it holds on every server)
        await db.query('DELETE FROM users WHERE id = $1', [id]);
        users = users.filter((u) => u.id !== id && u.createdBy !== id);
      },
    },
    settings: {
      get: () => settings,
      set(key, val) {
        if (val == null) delete settings[key]; else settings[key] = val;
        return chain(() => (val == null ? db.query('DELETE FROM app_settings WHERE key = $1', [key])
          : db.query('INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [key, JSON.stringify(val)])));
      },
    },
    audit(userId, action, detail) {
      const u = byId(userId);
      return chain(async () => {
        await db.query('INSERT INTO audit_events (user_id, username, action, detail) VALUES ($1, $2, $3, $4::jsonb)', [u ? u.id : null, u ? u.username : null, action, JSON.stringify(detail || {})]);
        if (++auditCount % 500 === 0) await db.query('DELETE FROM audit_events WHERE id < (SELECT MAX(id) FROM audit_events) - 50000'); // keep the log from growing forever
      });
    },
    async recentAudit(n) {
      return (await db.query('SELECT id, user_id, username, action, detail, created_at FROM audit_events ORDER BY id DESC LIMIT $1', [n]))
        .rows.map((r) => ({ t: iso(r.created_at), userId: r.user_id, user: r.username || '(deleted)', action: r.action, detail: r.detail || {} }));
    },
    savedReports: {
      async list(userId) { return (await db.query('SELECT id, name, config, created_at FROM saved_reports WHERE user_id = $1 ORDER BY created_at, name', [userId])).rows.map((r) => ({ id: r.id, name: r.name, config: r.config, createdAt: iso(r.created_at) })); },
      async add(userId, name, config) {
        const cur = (await db.query('SELECT id FROM saved_reports WHERE user_id = $1 AND name = $2', [userId, name])).rows[0];
        if (cur) { await db.query('UPDATE saved_reports SET config = $2::jsonb WHERE id = $1', [cur.id, JSON.stringify(config)]); return { id: cur.id, name, config }; }
        const id = crypto.randomUUID();
        await db.query('INSERT INTO saved_reports (id, user_id, name, config) VALUES ($1, $2, $3, $4::jsonb)', [id, userId, name, JSON.stringify(config)]);
        return { id, name, config, createdAt: new Date().toISOString() };
      },
      async remove(userId, id) { const r = await db.query('DELETE FROM saved_reports WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]); return r.rows.length > 0; },
    },
  };

  await load();
  // one-time import of the old JSON file into an empty database
  if (!users.length && !settings.migrated_from_json && json.users.length) {
    const members = json.users.filter((u) => u.role === 'member'), others = json.users.filter((u) => u.role !== 'member');
    for (const [k, v] of Object.entries(json.settings || {})) if (v != null) await backend.settings.set(k, v);
    for (const u of [...others, ...members]) await backend.users.add(u); // managers first: a member points at their manager
    const known = new Set(json.users.map((u) => u.id)), names = Object.fromEntries(json.users.map((u) => [u.id, u.username]));
    for (const e of json.audit || []) await db.query('INSERT INTO audit_events (user_id, username, action, detail, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)', [known.has(e.userId) ? e.userId : null, names[e.userId] || null, e.action, JSON.stringify(e.detail || {}), e.t]);
    await backend.settings.set('migrated_from_json', { at: new Date().toISOString(), users: json.users.length, auditEvents: (json.audit || []).length });
    await queue; backend.imported = { users: json.users.length, auditEvents: (json.audit || []).length };
    log(`imported ${json.users.length} user(s) and ${(json.audit || []).length} activity event(s) from data/db.json into PostgreSQL (the file is left untouched as a backup)`);
  }
  setInterval(() => load().catch((e) => console.warn('[store] refresh failed:', e.message)), parseInt(process.env.STORE_REFRESH_MS || '30000', 10)).unref();
  return backend;
}

module.exports = { create };
