// tests must never pick up a developer's real .env (Google client, database ...)
if (process.env.NODE_ENV !== 'test') { try { process.loadEnvFile(require('path').join(__dirname, '.env')); } catch { /* no .env, fine */ } }
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const store = require('./lib/store');
const { SCOPE_DIMENSION } = require('./lib/catalog');
const provider = require('./lib/adsense');
const google = require('./lib/google');
const dates = require('./lib/dates');
const db = require('./lib/db');
const syncService = require('./lib/sync/service');
const scheduler = require('./lib/sync/scheduler');
const { runReport, effective, accountActive, isAdmin, HttpError, ALL } = require('./lib/reports');

const app = express();
app.use(express.json({ limit: '100kb' }));
// the React app (frontend/dist, built with 'npm run build' in ../frontend); in development Vite serves it and proxies /api here
const DIST = path.join(__dirname, '..', 'frontend', 'dist');
app.use(express.static(DIST));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Cache-Control': req.path.startsWith('/api') ? 'no-store' : 'no-cache' }); next(); });

// ---- start-up: pick the storage (PostgreSQL when configured, otherwise the JSON file), then create the first admin if needed.
// Requests wait for this to finish, so nothing is served from half-loaded data.
const ready = (async () => {
  const info = await store.init();
  console.log(`Storage: ${info.backend === 'postgres' ? 'PostgreSQL' : 'JSON file (no database configured)'}`);
  if (!store.users.all().length) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
    await store.users.add({ id: crypto.randomUUID(), username, name: 'Administrator', role: 'admin', active: true, passwordHash: store.hashPassword(password), permissions: null, createdAt: new Date().toISOString() });
    console.log(`Created first admin "${username}". ${process.env.ADMIN_PASSWORD ? '' : 'Default password is ChangeMe123! - change it now.'}`);
  }
})();
app.ready = ready;
app.use('/api', (req, res, next) => { ready.then(() => next(), (e) => res.status(503).json({ error: 'The server could not start: ' + e.message })); });

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!(e instanceof HttpError) && !e.status) console.error(e);
  res.status(e.status || 500).json({ error: e instanceof HttpError ? e.message : e.status ? e.message : 'Server error: ' + e.message });
});

// ---- login throttle
const attempts = new Map();
function throttle(key) {
  const now = Date.now(); const a = (attempts.get(key) || []).filter((t) => now - t < 15 * 60000);
  attempts.set(key, a);
  if (a.length >= 10) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  return () => a.push(now);
}

const publicUser = (u) => ({
  id: u.id, username: u.username, name: u.name, role: u.role, active: u.active, permissions: u.permissions, createdAt: u.createdAt, createdBy: u.createdBy, lastLogin: u.lastLogin,
  createdByName: (store.users.byId(u.createdBy) || {}).name || null, teamSize: store.users.all().filter((x) => x.createdBy === u.id && x.role === 'member').length,
});

app.post('/api/login', wrap(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Username and password required');
  const fail = throttle(req.ip + '|' + username.toLowerCase());
  const u = store.users.byName(username);
  const ok = u && accountActive(u) && store.verifyPassword(password, u.passwordHash);
  if (!ok) { fail(); throw new HttpError(401, 'Invalid credentials'); }
  u.lastLogin = new Date().toISOString(); await store.users.touchLogin(u);
  store.audit(u.id, 'login', {});
  res.json({ token: store.signToken({ uid: u.id }), user: publicUser(u) });
}));

// ---- Google OAuth callback (browser redirect from Google: no Bearer token, so it is authenticated by the one-time `state`)
const baseUrl = (req) => (process.env.PUBLIC_URL || `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`).replace(/\/$/, '');
// same path AdNexus uses for its AdSense sign-in; the older /api/oauth/callback keeps working as an alias
const CALLBACK_PATH = '/auth/adsense/callback';
const redirectUri = (req) => process.env.GOOGLE_REDIRECT_URI || baseUrl(req) + CALLBACK_PATH;
const oauthCallback = async (req, res) => {
  // FRONTEND_URL is only needed when the React dev server runs on another port than the API
  const done = (q) => res.redirect((process.env.FRONTEND_URL || '').replace(/\/$/, '') + '/#' + q);
  const { code, state, error } = req.query;
  try { await ready; } catch (e) { return done('oauth=error&msg=' + encodeURIComponent('The server is still starting: ' + String(e.message).slice(0, 120))); }
  if (error) return done('oauth=error&msg=' + encodeURIComponent(String(error).slice(0, 120)));
  try {
    const uid = await google.finish(String(state || ''), String(code || ''));
    let msg = '';
    try { const accts = await google.listAccounts(); if (accts.length === 1) google.setAccount(accts[0].id, accts[0].name); else msg = 'choose'; } catch (e) { msg = 'noaccounts'; }
    store.audit(uid, 'google.connect', { email: google.status().email });
    done('oauth=ok' + (msg ? '&next=' + msg : ''));
  } catch (e) { done('oauth=error&msg=' + encodeURIComponent(String(e.message).slice(0, 200))); }
};
app.get([CALLBACK_PATH, '/api/oauth/callback'], oauthCallback);

// ---- auth middleware
app.use('/api', (req, res, next) => {
  const p = store.verifyToken((req.get('authorization') || '').replace(/^Bearer /, ''));
  const u = p && store.users.byId(p.uid);
  if (!accountActive(u)) return res.status(401).json({ error: 'Please sign in' });
  req.user = u; next();
});
const adminOnly = (req, res, next) => (isAdmin(req.user) ? next() : res.status(403).json({ error: 'Admin only' }));
const canManage = (u) => isAdmin(u) || (u.role === 'subadmin' && effective(u).canManageUsers);
const managerOnly = (req, res, next) => (canManage(req.user) ? next() : res.status(403).json({ error: "You don't have permission to manage users" }));

app.get('/api/me', wrap(async (req, res) => {
  const perm = effective(req.user); const cat = provider.catalog();
  res.json({
    user: publicUser(req.user), effective: { ...perm, maxUsers: perm.maxUsers === Infinity ? null : perm.maxUsers }, mode: cat.mode, scopeDimension: SCOPE_DIMENSION,
    canManageUsers: canManage(req.user),
    // only expose what this user may use
    dimensions: cat.dimensions.filter((d) => perm.dimensions === ALL || perm.dimensions.includes(d.id)),
    metrics: cat.metrics.filter((m) => perm.metrics === ALL || perm.metrics.includes(m.id)),
    allDimensions: isAdmin(req.user) ? cat.dimensions : undefined,
    allMetrics: isAdmin(req.user) ? cat.metrics : undefined,
  });
}));

app.post('/api/report', wrap(async (req, res) => {
  const out = await runReport(req.user, req.body);
  store.audit(req.user.id, 'report', { m: req.body.metrics, d: req.body.dimensions, f: (req.body.filters || []).length });
  res.json(out);
}));

// distinct values for a dimension (filter value suggestions); goes through the same permission pipeline
app.get('/api/values', wrap(async (req, res) => {
  const dim = String(req.query.dimension || '');
  const perm = effective(req.user);
  const days = Math.min(90, perm.maxDays || 90);
  const metric = perm.metrics === ALL ? 'IMPRESSIONS' : perm.metrics[0];
  if (!metric) return res.json({ values: [] });
  const end = dates.todayInTZ();
  const start = dates.shiftYMD(end, -(days - 1));
  const r = await runReport(req.user, { metrics: [metric], dimensions: [dim], dateRange: { preset: 'CUSTOM', start, end }, limit: 500, sortBy: metric });
  res.json({ values: r.rows.map((x) => x[dim]).filter(Boolean).slice(0, 500) });
}));

// sites the caller may hand out: everything for the admin, otherwise only the caller's own allowed sites
app.get('/api/sites', managerOnly, wrap(async (req, res) => {
  const perm = effective(req.user); let sites = await provider.listSites();
  if (perm.sites !== ALL) sites = [...new Set([...sites.filter((s) => perm.sites.includes(s)), ...perm.sites])].sort();
  res.json({ sites });
}));

app.post('/api/me/password', wrap(async (req, res) => {
  const { current, next } = req.body || {};
  if (typeof next !== 'string' || next.length < 8) throw new HttpError(400, 'New password must be at least 8 characters');
  if (!store.verifyPassword(String(current), req.user.passwordHash)) throw new HttpError(403, 'Current password is wrong');
  req.user.passwordHash = store.hashPassword(next); await store.users.update(req.user);
  res.json({ ok: true });
}));

/* ---------------- users: admin manages sub-admins, sub-admins (if allowed) manage their own team ---------------- */
function cleanPermissions(p = {}, { manager = false } = {}) {
  const cat = provider.catalog();
  const dimIds = new Set(cat.dimensions.map((x) => x.id)), metIds = new Set(cat.metrics.map((x) => x.id));
  const pick = (v, valid) => (v === ALL ? ALL : Array.isArray(v) ? [...new Set(v.filter((x) => valid.has(x)))] : []);
  const sites = p.sites === ALL ? ALL : Array.isArray(p.sites) ? [...new Set(p.sites.filter((s) => typeof s === 'string' && s.length < 200))] : [];
  const maxDays = Number.isInteger(p.maxDays) && p.maxDays > 0 && p.maxDays <= 3650 ? p.maxDays : null;
  const out = { metrics: pick(p.metrics, metIds), dimensions: pick(p.dimensions, dimIds), sites, maxDays, canExport: !!p.canExport };
  if (manager) { out.canManageUsers = !!p.canManageUsers; out.maxUsers = Number.isInteger(p.maxUsers) && p.maxUsers > 0 && p.maxUsers <= 500 ? p.maxUsers : 10; }
  return out;
}
// a manager can never hand out more than they hold
function withinParent(c, pe) {
  const chk = (kind, cv, pv) => {
    if (pv === ALL) return;
    if (cv === ALL) throw new HttpError(403, `You can't grant all ${kind}: you only have some of them yourself`);
    const bad = cv.filter((x) => !pv.includes(x));
    if (bad.length) throw new HttpError(403, `You can't grant ${kind} you don't have: ${bad.slice(0, 3).join(', ')}`);
  };
  chk('metrics', c.metrics, pe.metrics); chk('dimensions', c.dimensions, pe.dimensions); chk('sites', c.sites, pe.sites);
  if (pe.maxDays && (!c.maxDays || c.maxDays > pe.maxDays)) throw new HttpError(403, `Your own reports are limited to ${pe.maxDays} days, so team members can't exceed that`);
  if (c.canExport && !pe.canExport) throw new HttpError(403, "You can't grant export because you don't have it");
}
const validUsername = (s) => typeof s === 'string' && /^[a-zA-Z0-9._-]{3,40}$/.test(s);
const teamOf = (u) => store.users.all().filter((x) => x.createdBy === u.id && x.role === 'member');

app.get('/api/users', managerOnly, wrap(async (req, res) => {
  const list = isAdmin(req.user) ? store.users.all() : teamOf(req.user);
  const eff = effective(req.user);
  res.json({ users: list.map(publicUser), limit: isAdmin(req.user) ? null : eff.maxUsers });
}));

app.post('/api/users', managerOnly, wrap(async (req, res) => {
  const { username, name, password, permissions } = req.body || {};
  const admin = isAdmin(req.user);
  if (!validUsername(username)) throw new HttpError(400, 'Username: 3-40 chars, letters, numbers . _ -');
  if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (store.users.byName(username)) throw new HttpError(409, 'Username already exists');
  const perms = cleanPermissions(permissions, { manager: admin });
  if (!admin) {
    const pe = effective(req.user);
    if (teamOf(req.user).length >= pe.maxUsers) throw new HttpError(403, `Your team is limited to ${pe.maxUsers} people`);
    withinParent(perms, pe);
  }
  const u = await store.users.add({
    id: crypto.randomUUID(), username, name: String(name || username).slice(0, 80), role: admin ? 'subadmin' : 'member', active: true,
    passwordHash: store.hashPassword(password), permissions: perms, createdBy: req.user.id, createdAt: new Date().toISOString(),
  });
  store.audit(req.user.id, 'user.create', { username, role: u.role });
  res.status(201).json({ user: publicUser(u) });
}));

function target(req) {
  const u = store.users.byId(req.params.id);
  if (!u) throw new HttpError(404, 'User not found');
  if (u.role === 'admin') throw new HttpError(403, 'Admin accounts cannot be modified here');
  if (!isAdmin(req.user) && !(u.role === 'member' && u.createdBy === req.user.id)) throw new HttpError(404, 'User not found');
  return u;
}
app.patch('/api/users/:id', managerOnly, wrap(async (req, res) => {
  const u = target(req); const b = req.body || {}, admin = isAdmin(req.user);
  if (b.permissions !== undefined) {
    const perms = cleanPermissions(b.permissions, { manager: admin && u.role === 'subadmin' });
    if (!admin) withinParent(perms, effective(req.user));
    u.permissions = perms;
  }
  if (b.name !== undefined) u.name = String(b.name).slice(0, 80);
  if (b.active !== undefined) u.active = !!b.active;
  if (b.password !== undefined) {
    if (typeof b.password !== 'string' || b.password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    u.passwordHash = store.hashPassword(b.password);
  }
  await store.users.update(u); store.audit(req.user.id, 'user.update', { username: u.username });
  res.json({ user: publicUser(u) });
}));
app.delete('/api/users/:id', managerOnly, wrap(async (req, res) => {
  const u = target(req);
  const team = u.role === 'subadmin' ? teamOf(u) : []; // deleting a manager removes their team too
  for (const m of team) await store.users.remove(m.id);
  await store.users.remove(u.id);
  store.audit(req.user.id, 'user.delete', { username: u.username, alsoRemoved: team.length });
  res.json({ ok: true, removedTeam: team.length });
}));
app.get('/api/audit', adminOnly, wrap(async (req, res) => res.json({ events: await store.recentAudit(200) })));

// saved reports belong to the person who saved them (Reports > Report builder > Saved reports)
app.get('/api/saved-reports', wrap(async (req, res) => res.json({ reports: await store.savedReports.list(req.user.id) })));
app.post('/api/saved-reports', wrap(async (req, res) => {
  const name = String((req.body || {}).name || '').trim().slice(0, 80), config = (req.body || {}).config;
  if (!name) throw new HttpError(400, 'Give the report a name');
  if (!config || typeof config !== 'object' || JSON.stringify(config).length > 20000) throw new HttpError(400, 'Invalid report settings');
  res.status(201).json({ report: await store.savedReports.add(req.user.id, name, config) });
}));
app.delete('/api/saved-reports/:id', wrap(async (req, res) => { await store.savedReports.remove(req.user.id, req.params.id); res.json({ ok: true }); }));

/* ---------------- Google connection (admin) ---------------- */
const integration = (req) => ({ ...google.status(), redirectUri: redirectUri(req), mode: provider.MODE });
app.get('/api/integration', adminOnly, wrap(async (req, res) => res.json(integration(req))));
app.post('/api/integration/connect', adminOnly, wrap(async (req, res) => res.json({ url: google.begin(redirectUri(req), req.user.id) })));
app.get('/api/integration/accounts', adminOnly, wrap(async (req, res) => {
  try { res.json({ accounts: await google.listAccounts() }); } catch (e) { throw new HttpError(502, e.message); }
}));
app.post('/api/integration/account', adminOnly, wrap(async (req, res) => {
  const id = String((req.body || {}).account || '');
  let list; try { list = await google.listAccounts(); } catch (e) { throw new HttpError(502, e.message); }
  const a = list.find((x) => x.id === id); if (!a) throw new HttpError(400, 'That AdSense account is not available to the connected Google user');
  google.setAccount(a.id, a.name); store.audit(req.user.id, 'google.account', { account: a.id });
  res.json(integration(req));
}));
app.post('/api/integration/test', adminOnly, wrap(async (req, res) => {
  const st = google.status(); if (!st.connected || !st.account) throw new HttpError(400, 'Connect a Google account and choose an AdSense account first');
  const end = dates.todayInTZ(), start = dates.shiftYMD(end, -6);
  try { const r = await provider.fetchLive({ start, end, metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS'], dimensions: [], filters: [], limit: 1 }); res.json({ ok: true, currency: r.currency, totals: r.totals }); }
  catch (e) { throw new HttpError(502, e.message); }
}));
app.post('/api/integration/mode', adminOnly, wrap(async (req, res) => {
  const useDemo = !!(req.body || {}).useDemo;
  if (!useDemo && !(google.status().connected && google.status().account)) throw new HttpError(400, 'Connect Google and choose an AdSense account before switching to live data');
  google.setUseDemo(useDemo); store.audit(req.user.id, 'google.mode', { useDemo });
  res.json(integration(req));
}));
app.post('/api/integration/disconnect', adminOnly, wrap(async (req, res) => { await google.disconnect(); store.audit(req.user.id, 'google.disconnect', {}); res.json(integration(req)); }));


/* ---------------- Data sync (stored data + scheduler) ---------------- */
app.get('/api/sync/status', adminOnly, wrap(async (req, res) => res.json(await syncService.status())));
app.post('/api/sync/run', adminOnly, wrap(async (req, res) => {
  const { job, start, end } = req.body || {};
  if (!db.configured() && !db.isReady()) throw new HttpError(400, 'No database is configured. Set PG_HOST / PG_DATABASE (or DATABASE_URL) in the backend .env and restart.');
  if (!['today', 'recent', 'backfill', 'range'].includes(job)) throw new HttpError(400, 'Unknown job');
  if (job === 'range') { const err = syncService.checkRange(start, end); if (err) throw new HttpError(400, err.message); }
  const run = job === 'today' ? syncService.syncToday() : job === 'recent' ? syncService.syncRecent() : job === 'backfill' ? syncService.backfillTick({ untilDone: true }) : syncService.syncRange(start, end);
  run.catch((e) => console.warn('[sync] manual ' + job + ' failed:', e.message)); // runs in the background; progress shows in /api/sync/status
  store.audit(req.user.id, 'sync.run', { job, start, end });
  res.status(202).json({ started: true, job });
}));
app.post('/api/sync/backfill/reset', adminOnly, wrap(async (req, res) => {
  const r = await syncService.resetBackfill(); store.audit(req.user.id, 'sync.backfill.reset', {});
  syncService.backfillTick({ untilDone: true }).catch((e) => console.warn('[sync] backfill failed:', e.message));
  res.json(r);
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// single-page app: any other GET returns the React shell so deep links like /admin/connections work
app.get('*', (req, res) => {
  const index = path.join(DIST, 'index.html');
  if (require('fs').existsSync(index)) return res.sendFile(index);
  res.status(404).send('Frontend not built yet. Run: cd frontend && npm install && npm run build  (or npm run dev for development).');
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  ready.then(() => app.listen(port, () => {
    console.log(`AdSense dashboard on http://localhost:${port}  [${provider.MODE.toUpperCase()} data]`);
    scheduler.start(); // hourly + daily + backfill sync into PostgreSQL (no-op without a configured database)
  }), (e) => { console.error('Cannot start: ' + e.message); process.exit(1); });
}
module.exports = app;
