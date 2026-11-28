try { process.loadEnvFile(require('path').join(__dirname, '.env')); } catch { /* no .env, fine */ }
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const store = require('./lib/store');
const { SCOPE_DIMENSION } = require('./lib/catalog');
const provider = require('./lib/adsense');
const google = require('./lib/google');
const finance = require('./lib/finance/engine');
const financeSources = require('./lib/finance/sources');
const demoData = require('./lib/finance/demo');
const { runReport, effective, accountActive, isAdmin, HttpError, ALL } = require('./lib/reports');

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Cache-Control': req.path.startsWith('/api') ? 'no-store' : 'no-cache' }); next(); });

// ---- bootstrap first admin
if (!store.users.all().length) {
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
  store.users.add({ id: crypto.randomUUID(), username, name: 'Administrator', role: 'admin', active: true, passwordHash: store.hashPassword(password), permissions: null, createdAt: new Date().toISOString() });
  console.log(`Created first admin "${username}". ${process.env.ADMIN_PASSWORD ? '' : 'Default password is ChangeMe123! - change it now.'}`);
}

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
  u.lastLogin = new Date().toISOString(); store.users.save();
  store.audit(u.id, 'login', {});
  res.json({ token: store.signToken({ uid: u.id }), user: publicUser(u) });
}));

// ---- Google OAuth callback (browser redirect from Google: no Bearer token, so it is authenticated by the one-time `state`)
const baseUrl = (req) => (process.env.PUBLIC_URL || `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const redirectUri = (req) => process.env.GOOGLE_REDIRECT_URI || baseUrl(req) + '/api/oauth/callback';
app.get('/api/oauth/callback', async (req, res) => {
  const done = (q) => res.redirect('/#' + q);
  const { code, state, error } = req.query;
  if (error) return done('oauth=error&msg=' + encodeURIComponent(String(error).slice(0, 120)));
  try {
    const uid = await google.finish(String(state || ''), String(code || ''));
    let msg = '';
    try { const accts = await google.listAccounts(); if (accts.length === 1) google.setAccount(accts[0].id, accts[0].name); else msg = 'choose'; } catch (e) { msg = 'noaccounts'; }
    store.audit(uid, 'google.connect', { email: google.status().email });
    done('oauth=ok' + (msg ? '&next=' + msg : ''));
  } catch (e) { done('oauth=error&msg=' + encodeURIComponent(String(e.message).slice(0, 200))); }
});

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
    canManageUsers: canManage(req.user), canFinance: isAdmin(req.user) || !!perm.finance,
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
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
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
  req.user.passwordHash = store.hashPassword(next); store.users.save();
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
  out.finance = !!p.finance;
  out.apps = p.apps === ALL ? ALL : Array.isArray(p.apps) ? [...new Set(p.apps.filter((x) => typeof x === 'string' && x.length < 100))] : [];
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
  chk('metrics', c.metrics, pe.metrics); chk('dimensions', c.dimensions, pe.dimensions); chk('sites', c.sites, pe.sites); chk('apps', c.apps, pe.apps);
  if (c.finance && !pe.finance) throw new HttpError(403, "You can't grant finance access because you don't have it");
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
  const u = store.users.add({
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
  store.users.save(); store.audit(req.user.id, 'user.update', { username: u.username });
  res.json({ user: publicUser(u) });
}));
app.delete('/api/users/:id', managerOnly, wrap(async (req, res) => {
  const u = target(req);
  const team = u.role === 'subadmin' ? teamOf(u) : []; // deleting a manager removes their team too
  team.forEach((m) => store.users.remove(m.id)); store.users.remove(u.id);
  store.audit(req.user.id, 'user.delete', { username: u.username, alsoRemoved: team.length });
  res.json({ ok: true, removedTeam: team.length });
}));
app.get('/api/audit', adminOnly, wrap(async (req, res) => {
  const names = Object.fromEntries(store.users.all().map((u) => [u.id, u.username]));
  res.json({ events: store.getAudit().slice(-200).reverse().map((e) => ({ ...e, user: names[e.userId] || '(deleted)' })) });
}));

/* ---------------- Google connection (admin) ---------------- */
const integration = (req) => ({ ...google.status(), redirectUri: redirectUri(req), mode: provider.MODE });
app.get('/api/integration', adminOnly, wrap(async (req, res) => res.json(integration(req))));
app.post('/api/integration/connect', adminOnly, wrap(async (req, res) => res.json({ url: google.begin(redirectUri(req), req.user.id, Array.isArray((req.body || {}).services) ? req.body.services : []) })));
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
  const end = new Date().toISOString().slice(0, 10), start = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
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


/* ---------------- Finance: apps mapping, GST settings, combined sheet ---------------- */
const canFinance = (u) => isAdmin(u) || !!effective(u).finance;
const financeOnly = (req, res, next) => (canFinance(req.user) ? next() : res.status(403).json({ error: "You don't have access to finance data" }));
const strList = (v, max = 20, len = 120) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter((x) => x && x.length <= len))].slice(0, max) : []);
function cleanApp(b = {}) {
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) throw new HttpError(400, 'Give the app a name');
  const platform = ['android', 'ios', 'both'].includes(b.platform) ? b.platform : 'android';
  const gst = b.gstRate === '' || b.gstRate == null ? null : Number(b.gstRate);
  if (gst !== null && (!isFinite(gst) || gst < 0 || gst > 100)) throw new HttpError(400, 'App GST rate must be between 0 and 100, or empty to use the default');
  const prop = String(b.firebaseProperty || '').trim();
  if (prop && !/^\d{1,20}$/.test(prop)) throw new HttpError(400, 'Firebase / GA4 property ID is a number, e.g. 412345678');
  return { name, platform, admobAppId: String(b.admobAppId || '').trim().slice(0, 120), adManagerUnits: strList(b.adManagerUnits), adsCampaigns: strList(b.adsCampaigns), firebaseProperty: prop, gstRate: gst };
}
const nameTaken = (name, exceptId) => store.apps.all().some((a) => a.id !== exceptId && a.name.toLowerCase() === name.toLowerCase());
const appsFor = (u) => { const p = effective(u); return store.apps.all().filter((a) => p.apps === ALL || p.apps.includes(a.id)); };

// list apps: the admin sees everything; finance users / managers only the apps within their scope
app.get('/api/apps', wrap(async (req, res) => {
  if (!canFinance(req.user) && !canManage(req.user)) throw new HttpError(403, 'Not allowed');
  res.json({ apps: appsFor(req.user), mode: provider.MODE });
}));
app.post('/api/apps', adminOnly, wrap(async (req, res) => {
  const a = cleanApp(req.body); if (nameTaken(a.name)) throw new HttpError(409, 'An app with that name already exists');
  const saved = store.apps.add({ id: crypto.randomUUID(), ...a, createdAt: new Date().toISOString() });
  store.audit(req.user.id, 'app.create', { name: a.name }); res.status(201).json({ app: saved });
}));
app.patch('/api/apps/:id', adminOnly, wrap(async (req, res) => {
  const cur = store.apps.byId(req.params.id); if (!cur) throw new HttpError(404, 'App not found');
  const a = cleanApp({ ...cur, ...req.body }); if (nameTaken(a.name, cur.id)) throw new HttpError(409, 'An app with that name already exists');
  Object.assign(cur, a); store.apps.save(); store.audit(req.user.id, 'app.update', { name: a.name }); res.json({ app: cur });
}));
app.delete('/api/apps/:id', adminOnly, wrap(async (req, res) => {
  const cur = store.apps.byId(req.params.id); if (!cur) throw new HttpError(404, 'App not found');
  store.apps.remove(cur.id);
  store.users.all().forEach((u) => { const p = u.permissions; if (p && Array.isArray(p.apps)) p.apps = p.apps.filter((x) => x !== cur.id); }); store.users.save();
  store.audit(req.user.id, 'app.delete', { name: cur.name }); res.json({ ok: true });
}));
app.post('/api/apps/demo', adminOnly, wrap(async (req, res) => {
  let added = 0;
  for (const d of demoData.demoMappings()) { if (nameTaken(d.name)) continue; store.apps.add({ id: crypto.randomUUID(), ...cleanApp(d), createdAt: new Date().toISOString() }); added++; }
  store.audit(req.user.id, 'app.demo', { added }); res.json({ added });
}));
app.get('/api/finance/options', adminOnly, wrap(async (req, res) => res.json(await financeSources.options())));
app.get('/api/finance/settings', financeOnly, wrap(async (req, res) => res.json({ settings: finance.getSettings() })));
app.put('/api/finance/settings', adminOnly, wrap(async (req, res) => { const s = finance.saveSettings(req.body); store.audit(req.user.id, 'finance.settings', s); res.json({ settings: s }); }));
app.post('/api/finance', financeOnly, wrap(async (req, res) => {
  const out = await finance.buildSheet(req.user, req.body);
  store.audit(req.user.id, 'finance', { g: out.groupBy, days: out.range.days }); res.json(out);
}));

/* ---------------- Google services: AdMob / Ad Manager / Google Ads / Firebase ---------------- */
app.get('/api/integration/discover/:name', adminOnly, wrap(async (req, res) => {
  try {
    if (req.params.name === 'admob') return res.json({ items: await google.listAdmobAccounts() });
    if (req.params.name === 'admanager') return res.json({ items: await google.listAdManagerNetworks() });
    if (req.params.name === 'firebase') return res.json({ items: await google.listGa4Properties() });
  } catch (e) { throw new HttpError(502, e.message); }
  throw new HttpError(400, 'Nothing to discover for that service');
}));
app.put('/api/integration/service/:name', adminOnly, wrap(async (req, res) => {
  const n = req.params.name; if (!google.SERVICES.includes(n)) throw new HttpError(404, 'Unknown service');
  const b = req.body || {}, patch = {}, id = (v, re, msg) => { const s = String(v || '').trim(); if (s && !re.test(s)) throw new HttpError(400, msg); return s; };
  if (n === 'admob' && b.account !== undefined) patch.account = id(b.account, /^(accounts\/)?pub-\d{10,20}$/, 'AdMob publisher ID looks like pub-1234567890123456');
  if (n === 'admanager' && b.network !== undefined) patch.network = id(b.network, /^\d{3,20}$/, 'Ad Manager network code is a number');
  if (n === 'ads') {
    if (b.customerId !== undefined) patch.customerId = id(b.customerId, /^\d{3}-?\d{3}-?\d{4}$/, 'Google Ads customer ID looks like 123-456-7890');
    if (b.loginCustomerId !== undefined) patch.loginCustomerId = id(b.loginCustomerId, /^\d{3}-?\d{3}-?\d{4}$/, 'Manager account ID looks like 123-456-7890');
  }
  google.setService(n, patch);
  if (b.enabled !== undefined) {
    const st = google.serviceStatus()[n];
    if (b.enabled && !st.authorized) throw new HttpError(400, 'Reconnect Google and tick this service so Google grants access to it');
    if (b.enabled && !st.configured) throw new HttpError(400, n === 'ads' && st.needsDeveloperToken ? 'Add GOOGLE_ADS_DEVELOPER_TOKEN to the .env file and restart the server' : 'Fill in the account details first');
    google.setService(n, { enabled: !!b.enabled });
  }
  store.audit(req.user.id, 'google.service', { service: n, enabled: b.enabled }); res.json(integration(req));
}));
app.post('/api/integration/service/:name/test', adminOnly, wrap(async (req, res) => {
  const n = req.params.name, st = google.serviceStatus()[n]; if (!st) throw new HttpError(404, 'Unknown service');
  if (!st.authorized || !st.configured) throw new HttpError(400, 'Finish connecting and configuring this service first');
  const e = new Date().toISOString().slice(0, 10), s = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
  const props = [...new Set(store.apps.all().map((a) => a.firebaseProperty).filter(Boolean))];
  try { const r = await financeSources.SOURCES[n].live(s, e, props); res.json({ ok: true, rows: r.rows.length, currency: r.currency }); } catch (err) { throw new HttpError(502, err.message); }
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`AdSense dashboard on http://localhost:${port}  [${provider.MODE.toUpperCase()} data]`));
}
module.exports = app;
