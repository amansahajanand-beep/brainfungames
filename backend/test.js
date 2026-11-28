// Permission-enforcement smoke tests. Run: npm test
process.env.NODE_ENV = 'test';
// node test.js --pg  runs everything against PostgreSQL (in-memory) instead of the JSON file
if (process.argv.includes('--pg')) require('./lib/db').setPool(require('./test-helpers/pgmem').createPgMemPool());
const os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'adsense-test-'));
process.env.ADMIN_PASSWORD = 'AdminPass123';
for (const k of ['GOOGLE_CLIENT_ID', 'ADSENSE_ACCOUNT']) delete process.env[k];
const app = require('./server');

(async () => {
  const srv = app.listen(0); const base = 'http://localhost:' + srv.address().port + '/api';
  const call = async (p, tok, body, method) => {
    const r = await fetch(base + p, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { s: r.status, j: await r.json() };
  };
  const rep = (tok, o) => call('/report', tok, { metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS'], dimensions: ['OWNED_SITE_DOMAIN_NAME'], dateRange: { preset: 'LAST_30_DAYS' }, ...o });

  assert.equal((await call('/report', null, {})).s, 401, 'unauthenticated blocked');
  assert.equal((await call('/login', null, { username: 'admin', password: 'bad' })).s, 401);
  const admin = (await call('/login', null, { username: 'admin', password: 'AdminPass123' })).j.token;

  let r = await rep(admin, {});
  assert.equal(r.s, 200); assert.equal(r.j.rows.length, 6, 'admin sees all 6 sites');
  r = await rep(admin, { filters: [{ dimension: 'COUNTRY_NAME', operator: 'EQUALS', value: 'India' }, { dimension: 'PLATFORM_TYPE_NAME', operator: 'REGEX', value: 'Mob|Tab' }], metricFilters: [{ metric: 'IMPRESSIONS', operator: 'GT', value: 1 }] });
  assert.equal(r.s, 200); assert(r.j.rows.length > 0);
  const allTotal = (await rep(admin, { dimensions: [] })).j.totals.ESTIMATED_EARNINGS;

  const c = await call('/users', admin, { username: 'sub1', name: 'Sub One', password: 'password123', permissions: { metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS'], dimensions: ['OWNED_SITE_DOMAIN_NAME', 'DATE', 'COUNTRY_NAME'], sites: ['newsdaily.example', 'techbuzz.example'], maxDays: 60, canExport: false } });
  assert.equal(c.s, 201);
  const sub = (await call('/login', null, { username: 'sub1', password: 'password123' })).j.token;

  r = await rep(sub, {});
  assert.deepEqual(r.j.rows.map((x) => x.OWNED_SITE_DOMAIN_NAME).sort(), ['newsdaily.example', 'techbuzz.example'], 'scoped to granted sites');
  assert(r.j.totals.ESTIMATED_EARNINGS < allTotal, 'totals are scoped too');
  r = await rep(sub, { filters: [{ dimension: 'OWNED_SITE_DOMAIN_NAME', operator: 'EQUALS', value: 'gamezone.example' }] });
  assert.equal(r.j.rows.length, 0, 'cannot widen to ungranted site via filter (no OR leak)');
  r = await rep(sub, { filters: [{ dimension: 'OWNED_SITE_DOMAIN_NAME', operator: 'REGEX', value: '.*' }] });
  assert.equal(r.s, 400, 'regex on scope dimension rejected');
  assert.equal((await rep(sub, { metrics: ['CLICKS'] })).s, 403, 'metric not granted');
  assert.equal((await rep(sub, { dimensions: ['PRODUCT_NAME'] })).s, 403, 'dimension not granted');
  assert.equal((await rep(sub, { filters: [{ dimension: 'PRODUCT_NAME', operator: 'EQUALS', value: 'x' }] })).s, 403, 'filter dimension not granted');
  assert.equal((await rep(sub, { metricFilters: [{ metric: 'CLICKS', operator: 'GT', value: 0 }] })).s, 403, 'metric filter not granted');
  assert.equal((await rep(sub, { dateRange: { preset: 'LAST_90_DAYS' } })).s, 403, 'maxDays enforced');
  assert.equal((await call('/users', sub)).s, 403, 'sub-admin cannot list users');
  assert.equal((await call('/users', sub, { username: 'x1x', password: 'password123' })).s, 403, 'sub-admin cannot create users');

  // changes apply immediately; disabling blocks the existing token
  await call('/users/' + c.j.user.id, admin, { permissions: { metrics: '*', dimensions: '*', sites: '*', maxDays: null, canExport: true } }, 'PATCH');
  assert.equal((await rep(sub, { metrics: ['CLICKS'], dimensions: ['PRODUCT_NAME'] })).s, 200, 'new permission live');
  await call('/users/' + c.j.user.id, admin, { active: false }, 'PATCH');
  assert.equal((await rep(sub, {})).s, 401, 'disabled user locked out');

  // ---- delegated team management
  const SITE = 'OWNED_SITE_DOMAIN_NAME';
  const mp = { metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS'], dimensions: [SITE, 'DATE', 'COUNTRY_NAME'], sites: ['newsdaily.example', 'techbuzz.example', 'recipes.example'], maxDays: 60, canExport: true, canManageUsers: true, maxUsers: 2 };
  const m = await call('/users', admin, { username: 'mgr1', name: 'Manager', password: 'password123', permissions: mp });
  assert.equal(m.s, 201); const mgr = (await call('/login', null, { username: 'mgr1', password: 'password123' })).j.token;
  assert.equal((await call('/users', mgr)).j.users.length, 0, 'manager starts with empty team');
  assert.equal((await call('/integration', mgr)).s, 403, 'manager cannot touch Google connection');
  assert.equal((await call('/audit', mgr)).s, 403, 'manager cannot read audit log');
  const ok = { metrics: ['ESTIMATED_EARNINGS'], dimensions: [SITE, 'DATE'], sites: ['newsdaily.example'], maxDays: 30, canExport: false };
  const mk = (name, perms) => call('/users', mgr, { username: name, password: 'password123', permissions: perms });
  assert.equal((await mk('mem1', { ...ok, sites: ['gamezone.example'] })).s, 403, 'cannot grant a site you lack');
  assert.equal((await mk('mem1', { ...ok, metrics: '*' })).s, 403, 'cannot grant all metrics');
  assert.equal((await mk('mem1', { ...ok, metrics: ['PAGE_VIEWS'] })).s, 403, 'cannot grant a metric you lack');
  assert.equal((await mk('mem1', { ...ok, maxDays: null })).s, 403, 'cannot exceed your own day limit');
  assert.equal((await mk('mem1', { ...ok, sites: '*' })).s, 403, 'cannot grant all sites');
  const mem = await mk('mem1', { ...ok, canManageUsers: true, maxUsers: 99 });
  assert.equal(mem.s, 201); assert.equal(mem.j.user.role, 'member'); assert(!mem.j.user.permissions.canManageUsers, 'members can never manage users');
  const memTok = (await call('/login', null, { username: 'mem1', password: 'password123' })).j.token;
  r = await rep(memTok, { metrics: ['ESTIMATED_EARNINGS'] });
  assert.deepEqual(r.j.rows.map((x) => x[SITE]), ['newsdaily.example'], 'team member limited to their site');
  assert.equal((await call('/users', memTok)).s, 403, 'member cannot list users');
  assert.equal((await rep(memTok, { metrics: ['IMPRESSIONS'] })).s, 403, 'member metric not granted');
  assert.equal((await call('/users/' + c.j.user.id, mgr, { name: 'hax' }, 'PATCH')).s, 404, "manager can't touch users outside their team");
  assert.equal((await call('/users/' + m.j.user.id, mgr, { active: false }, 'PATCH')).s, 404, 'manager cannot edit themselves via team API');
  const mem2 = await mk('mem2', { ...ok, sites: ['techbuzz.example'] });
  assert.equal(mem2.s, 201);
  assert.equal((await mk('mem3', ok)).s, 403, 'team size limit enforced');
  assert.equal((await call('/users/' + mem2.j.user.id, mgr, { permissions: { ...ok, sites: ['gamezone.example'] } }, 'PATCH')).s, 403, 'edit also clamped to manager scope');
  // shrinking the manager shrinks the team immediately
  const mem2Tok = (await call('/login', null, { username: 'mem2', password: 'password123' })).j.token;
  assert.equal((await rep(mem2Tok, { metrics: ['ESTIMATED_EARNINGS'] })).j.rows.length, 1);
  await call('/users/' + m.j.user.id, admin, { permissions: { ...mp, sites: ['newsdaily.example'] } }, 'PATCH');
  assert.equal((await rep(mem2Tok, { metrics: ['ESTIMATED_EARNINGS'] })).j.rows.length, 0, 'member loses sites when manager loses them');
  // disabling the manager locks the team out; deleting removes it
  await call('/users/' + m.j.user.id, admin, { active: false }, 'PATCH');
  assert.equal((await rep(memTok, {})).s, 401, 'team locked out when manager disabled');
  assert.equal((await call('/login', null, { username: 'mem1', password: 'password123' })).s, 401);
  await call('/users/' + m.j.user.id, admin, { active: true }, 'PATCH');
  const del = await call('/users/' + m.j.user.id, admin, null, 'DELETE');
  assert.equal(del.j.removedTeam, 2, 'deleting a manager removes their team');
  assert.equal((await call('/login', null, { username: 'mem1', password: 'password123' })).s, 401);

  // ---- Google connection
  let g = await call('/integration', admin); assert.equal(g.s, 200); assert.equal(g.j.connected, false); assert(/\/auth\/adsense\/callback$/.test(g.j.redirectUri), 'default redirect URI is /auth/adsense/callback');
  assert.equal(g.j.hasCredentials, false, 'no OAuth client until .env provides one');
  assert.equal((await call('/integration/connect', admin, {})).s, 400, 'cannot connect without .env client');
  assert.equal((await call('/integration/credentials', admin, { clientId: 'a', clientSecret: 'b' })).s, 404, 'no UI credential entry any more');
  process.env.GOOGLE_CLIENT_ID = '123-abc.apps.googleusercontent.com'; process.env.GOOGLE_CLIENT_SECRET = 'SUPERSECRETVALUE';
  g = await call('/integration', admin); assert.equal(g.j.hasCredentials, true); assert(!JSON.stringify(g.j).includes('SUPERSECRETVALUE'), 'secret never returned');
  const url = new URL((await call('/integration/connect', admin, {})).j.url);
  assert.equal(url.hostname, 'accounts.google.com'); assert(url.searchParams.get('code_challenge') && url.searchParams.get('state'));
  assert.equal(url.searchParams.get('access_type'), 'offline'); assert(url.searchParams.get('scope').includes('adsense.readonly'));
  const cb = await fetch(base + '/oauth/callback?code=x&state=forged', { redirect: 'manual' });
  assert.equal(cb.status, 302); assert(cb.headers.get('location').includes('oauth=error'), 'forged state rejected');
  const cb2 = await fetch(base.replace(/\/api$/, '') + '/auth/adsense/callback?code=x&state=forged', { redirect: 'manual' });
  assert.equal(cb2.status, 302); assert(cb2.headers.get('location').includes('oauth=error'), 'forged state rejected on the AdNexus-style path too');
  assert.equal((await call('/integration/mode', admin, { useDemo: false })).s, 400, 'cannot go live without a connection');
  assert.equal((await call('/integration/test', admin, {})).s, 400);
  assert.equal((await call('/integration/disconnect', admin, {})).s, 200);
  console.log('All permission tests passed');
  srv.close(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
