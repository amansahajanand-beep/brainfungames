// Permission-enforcement smoke tests. Run: npm test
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
  let g = await call('/integration', admin); assert.equal(g.s, 200); assert.equal(g.j.connected, false); assert(/\/api\/oauth\/callback$/.test(g.j.redirectUri));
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
  assert.equal((await call('/integration/mode', admin, { useDemo: false })).s, 400, 'cannot go live without a connection');
  assert.equal((await call('/integration/test', admin, {})).s, 400);
  assert.equal((await call('/integration/disconnect', admin, {})).s, 200);

  // ---- finance: apps, GST, combined sheet
  const near = (a, b, m) => assert(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), m + ` (${a} vs ${b})`);
  const sheet = (tok, o) => call('/finance', tok, { dateRange: { preset: 'LAST_30_DAYS' }, groupBy: ['app'], ...o });
  assert.equal((await sheet(admin, {})).j.rows.length, 0, 'no apps yet');
  assert((await sheet(admin, {})).j.warnings.some((w) => /No apps/.test(w)), 'tells admin to add apps');
  assert.equal((await call('/apps/demo', admin, {})).j.added, 6, 'demo apps added');
  assert.equal((await call('/apps/demo', admin, {})).j.added, 0, 'demo apps idempotent');
  assert.equal((await call('/apps', admin, { name: 'pixel racer' })).s, 409, 'duplicate app name rejected');
  assert.equal((await call('/finance/settings', admin, { gstRate: 150, gstOnExpense: true }, 'PUT')).s, 400, 'GST rate validated');
  await call('/finance/settings', admin, { gstRate: 18, gstOnExpense: true, gstOnRevenue: false }, 'PUT');
  let f = (await sheet(admin, {})).j;
  assert.equal(f.rows.length, 6); assert.equal(f.sources.every((x) => x.live === false), true, 'all four sources are demo here');
  for (const x of f.rows) {
    near(x.REVENUE, x.ADMOB_REVENUE + x.ADMANAGER_REVENUE, 'revenue = AdMob + Ad Manager');
    near(x.GST, x.AD_SPEND * 0.18, 'GST = 18% of spend');
    near(x.NET_PROFIT, x.REVENUE - x.AD_SPEND - x.GST, 'net profit after GST');
    near(x.ROAS, x.REVENUE / x.AD_SPEND, 'ROAS = revenue / spend');
    near(x.CPI, x.AD_SPEND / x.PAID_INSTALLS, 'CPI');
    assert(x.INSTALLS > 0 && x.DAU > 0, 'Firebase numbers present');
  }
  near(f.totals.NET_PROFIT, f.rows.reduce((s, x) => s + x.NET_PROFIT, 0), 'totals add up');
  assert(f.rows.some((x) => x.NET_PROFIT > 0) && f.rows.some((x) => x.NET_PROFIT < 0), 'demo has winners and losers');
  // GST on revenue too, plus a per-app override
  await call('/finance/settings', admin, { gstRate: 12, gstOnExpense: true, gstOnRevenue: true }, 'PUT');
  f = (await sheet(admin, {})).j; const row = f.rows[0];
  near(row.GST, (row.AD_SPEND + row.REVENUE) * 0.12, 'GST on expense and revenue');
  near(row.NET_PROFIT, row.REVENUE - row.AD_SPEND - row.GST, 'net profit with both GSTs');
  const appsList = (await call('/apps', admin)).j.apps, first = appsList.find((a) => a.name === row.APP);
  await call('/apps/' + first.id, admin, { gstRate: 5 }, 'PATCH');
  const o2 = (await sheet(admin, {})).j.rows.find((x) => x.APP === row.APP); near(o2.GST, (o2.AD_SPEND + o2.REVENUE) * 0.05, 'per-app GST override');
  // grouping
  const byDay = (await sheet(admin, { groupBy: ['date'] })).j; assert.equal(byDay.rows.length, 30, 'one row per day'); near(byDay.totals.REVENUE, f.totals.REVENUE, 'revenue is the same however it is grouped');
  assert((await sheet(admin, { groupBy: ['platform'] })).j.rows.length, 'platform grouping works');
  await call('/finance/settings', admin, { gstRate: 18, gstOnExpense: true, gstOnRevenue: false }, 'PUT');

  // ---- finance permissions
  const ids = (await call('/apps', admin)).j.apps.map((a) => a.id);
  const fin = await call('/users', admin, { username: 'fin1', password: 'password123', permissions: { metrics: ['IMPRESSIONS'], dimensions: ['DATE'], sites: ['newsdaily.example'], maxDays: 30, canExport: false, finance: true, apps: [ids[0], ids[1]], canManageUsers: true, maxUsers: 3 } });
  assert.equal(fin.s, 201); const finTok = (await call('/login', null, { username: 'fin1', password: 'password123' })).j.token;
  const nofin = await call('/users', admin, { username: 'nofin', password: 'password123', permissions: { metrics: ['IMPRESSIONS'], dimensions: ['DATE'], sites: [], canExport: false } });
  const nofinTok = (await call('/login', null, { username: 'nofin', password: 'password123' })).j.token;
  assert.equal((await sheet(nofinTok, {})).s, 403, 'no finance permission, no sheet');
  assert.equal((await call('/apps', nofinTok)).s, 403, 'no finance permission, no apps list');
  const fr = await sheet(finTok, {}); assert.equal(fr.s, 200); assert.equal(fr.j.rows.length, 2, 'scoped to the two granted apps');
  assert.equal(fr.j.unmapped, undefined, 'only admins see unmapped totals');
  assert.equal((await sheet(finTok, { dateRange: { preset: 'LAST_90_DAYS' } })).s, 403, 'maxDays applies to finance too');
  assert.equal((await call('/apps', finTok, { name: 'Sneaky' })).s, 403, 'only admin edits apps');
  assert.equal((await call('/finance/settings', finTok, { gstRate: 1, gstOnExpense: true }, 'PUT')).s, 403, 'only admin sets GST');
  assert.equal((await call('/finance/options', finTok)).s, 403, 'options are admin only');
  assert.equal((await call('/apps', finTok)).j.apps.length, 2, 'finance user lists only their apps');
  // a manager can only delegate apps/finance they hold
  const mkt = (n, p) => call('/users', finTok, { username: n, password: 'password123', permissions: { metrics: ['IMPRESSIONS'], dimensions: ['DATE'], sites: ['newsdaily.example'], maxDays: 30, canExport: false, ...p } });
  assert.equal((await mkt('team1', { finance: true, apps: [ids[2]] })).s, 403, 'cannot grant an app you lack');
  assert.equal((await mkt('team1', { finance: true, apps: '*' })).s, 403, 'cannot grant all apps');
  assert.equal((await mkt('team1', { finance: true, apps: [ids[0]] })).s, 201);
  const team1 = (await call('/login', null, { username: 'team1', password: 'password123' })).j.token;
  assert.deepEqual((await sheet(team1, {})).j.rows.map((x) => x.APP), [first.id === ids[0] ? first.name : (await call('/apps', admin)).j.apps.find((a) => a.id === ids[0]).name], 'team member sees one app');
  // unmapped data surfaces for the admin after an app is removed
  const victim = (await call('/apps', admin)).j.apps.find((a) => a.id === ids[5]);
  await call('/apps/' + victim.id, admin, null, 'DELETE');
  const um = (await sheet(admin, {})).j; assert.equal(um.rows.length, 5); assert(um.unmapped && um.unmapped.spend > 0 && um.unmapped.admob > 0, 'unmapped revenue/spend reported to admin');
  // services config
  const gs = await call('/integration', admin); assert.equal(gs.j.services.admob.live, false);
  assert.equal((await call('/integration/service/admob', admin, { enabled: true }, 'PUT')).s, 400, 'cannot enable a service before Google grants it');
  assert.equal((await call('/integration/service/admob', admin, { account: 'nope' }, 'PUT')).s, 400, 'publisher id validated');
  assert.equal((await call('/integration/service/ads', admin, { customerId: '12' }, 'PUT')).s, 400, 'customer id validated');
  assert.equal((await call('/integration/service/admob', finTok, { account: 'pub-1234567890123456' }, 'PUT')).s, 403, 'services are admin only');
  console.log('All permission tests passed');
  srv.close(); process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
