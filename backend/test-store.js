// PostgreSQL store tests (in-memory database). Run: node test-store.js
process.env.NODE_ENV = 'test';
const os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'adsense-store-test-'));
process.env.STORE_REFRESH_MS = '600000';
const { createPgMemPool } = require('./test-helpers/pgmem');
const db = require('./lib/db'), storePg = require('./lib/store-pg');

const OTHER = 'c0000000-0000-4000-8000-0000000000ff';
const U = (o) => ({ active: true, passwordHash: 'salt:hash', createdAt: '2026-11-01T10:00:00.000Z', ...o });
const perms = (o) => ({ metrics: [], dimensions: [], sites: [], maxDays: null, canExport: false, ...o });

(async () => {
  db.setPool(createPgMemPool());
  assert.equal(await db.init(), true);

  // ---- one-time import of the old JSON file
  const json = {
    users: [
      U({ id: 'a0000000-0000-4000-8000-000000000001', username: 'admin', name: 'Administrator', role: 'admin', permissions: null, lastLogin: '2026-11-20T08:00:00.000Z' }),
      U({ id: 'a0000000-0000-4000-8000-000000000002', username: 'agency', name: 'Agency', role: 'subadmin', createdBy: 'a0000000-0000-4000-8000-000000000001',
        permissions: perms({ metrics: ['ESTIMATED_EARNINGS', 'CLICKS'], dimensions: 'ALLDIMS', sites: ['newsdaily.example', 'techbuzz.example'], maxDays: 60, canExport: true, canManageUsers: true, maxUsers: 3 }) }),
      U({ id: 'a0000000-0000-4000-8000-000000000003', username: 'priya', name: 'Priya', role: 'member', createdBy: 'a0000000-0000-4000-8000-000000000002',
        permissions: perms({ metrics: ['CLICKS'], dimensions: ['DATE'], sites: ['newsdaily.example'], maxDays: 30 }) }),
    ],
    audit: [{ t: '2026-11-20T08:00:00.000Z', userId: 'a0000000-0000-4000-8000-000000000001', action: 'login', detail: {} }, { t: '2026-11-21T09:00:00.000Z', userId: 'gone', action: 'report', detail: { m: ['CLICKS'] } }],
    settings: { google: { clientNote: 'kept', account: 'pub-1' } },
  };
  json.users[1].permissions.dimensions = '*';
  let s = await storePg.create({ json });
  assert.deepEqual(s.imported, { users: 3, auditEvents: 2 });
  assert.equal(s.users.all().length, 3);
  const agency = s.users.byName('AGENCY');
  assert.equal(agency.permissions.dimensions, '*', 'all-dimensions flag round-trips');
  assert.deepEqual(agency.permissions.metrics.slice().sort(), ['CLICKS', 'ESTIMATED_EARNINGS']);
  assert.deepEqual(agency.permissions.sites.slice().sort(), ['newsdaily.example', 'techbuzz.example'], 'site grants come back as domains');
  assert.equal(agency.permissions.maxDays, 60); assert.equal(agency.permissions.canManageUsers, true); assert.equal(agency.permissions.maxUsers, 3);
  assert.equal(s.users.byId('a0000000-0000-4000-8000-000000000003').createdBy, agency.id, 'team member keeps their manager');
  assert.equal(s.users.byName('admin').permissions, null); assert.equal(s.users.byName('admin').lastLogin, '2026-11-20T08:00:00.000Z');
  assert.equal(s.settings.get().google.account, 'pub-1', 'settings imported'); assert(s.settings.get().migrated_from_json);
  const ev = await s.recentAudit(10); assert.equal(ev.length, 2); assert.equal(ev[0].action, 'report'); assert.equal(ev[0].user, '(deleted)', 'unknown user shown as deleted'); assert.equal(ev[1].user, 'admin');

  // ---- survives a restart (a fresh backend reads the same database) and never re-imports
  s = await storePg.create({ json });
  assert.equal(s.imported, null, 'no second import'); assert.equal(s.users.all().length, 3);
  assert.deepEqual(s.users.byName('priya').permissions, perms({ metrics: ['CLICKS'], dimensions: ['DATE'], sites: ['newsdaily.example'], maxDays: 30, canManageUsers: false, maxUsers: 10 }));

  // ---- add / update / login / remove
  const mgr = s.users.byName('agency');
  const nu = U({ id: 'b0000000-0000-4000-8000-000000000001', username: 'Sam', name: 'Sam', role: 'member', createdBy: mgr.id, permissions: perms({ metrics: ['CLICKS'], dimensions: ['DATE'], sites: ['recipes.example'] }) });
  await s.users.add(nu);
  await assert.rejects(s.users.add(U({ id: 'b0000000-0000-4000-8000-000000000002', username: 'sAM', name: 'Dup', role: 'member', createdBy: mgr.id, permissions: perms({}) })), 'same username in another case is refused by the database');
  nu.permissions = perms({ metrics: ['CLICKS', 'PAGE_VIEWS'], dimensions: ['DATE', 'COUNTRY_NAME'], sites: ['recipes.example', 'newsdaily.example'], canExport: true, maxDays: 14 }); nu.active = false; nu.name = 'Samuel';
  await s.users.update(nu);
  nu.lastLogin = '2026-11-28T12:00:00.000Z'; await s.users.touchLogin(nu);
  s = await storePg.create({ json });
  const sam = s.users.byName('sam');
  assert.equal(sam.name, 'Samuel'); assert.equal(sam.active, false); assert.equal(sam.lastLogin, '2026-11-28T12:00:00.000Z');
  assert.deepEqual(sam.permissions.metrics.slice().sort(), ['CLICKS', 'PAGE_VIEWS']); assert.deepEqual(sam.permissions.sites.slice().sort(), ['newsdaily.example', 'recipes.example']);
  assert.equal(sam.permissions.canExport, true); assert.equal(sam.permissions.maxDays, 14);
  const sitesRows = (await db.query("SELECT COUNT(*) AS n FROM sites WHERE domain = 'recipes.example'")).rows[0].n; assert.equal(Number(sitesRows), 1, 'a granted domain is one sites row, not one per user');
  await s.users.remove(s.users.byName('agency').id);
  assert.equal(s.users.byName('agency'), undefined); assert.equal(s.users.byName('priya'), undefined, "removing a sub-admin removes their team"); assert.equal(s.users.byName('sam'), undefined);
  assert.equal(Number((await db.query('SELECT COUNT(*) AS n FROM user_site_grants')).rows[0].n), 0, 'their grants went with them');
  assert.equal(s.users.all().length, 1);

  // ---- settings, activity, saved reports
  await s.settings.set('theme', { x: 1 }); await s.settings.set('google', null);
  s = await storePg.create({ json });
  assert.deepEqual(s.settings.get().theme, { x: 1 }); assert.equal(s.settings.get().google, undefined, 'a deleted setting stays deleted');
  const admin = s.users.byName('admin');
  await s.audit(admin.id, 'user.create', { username: 'x' }); await s.audit(admin.id, 'login', {});
  const recent = await s.recentAudit(2); assert.deepEqual(recent.map((e) => e.action), ['login', 'user.create']); assert.equal(recent[0].user, 'admin');
  const r1 = await s.savedReports.add(admin.id, 'Top countries', { dims: ['COUNTRY_NAME'], metrics: ['CLICKS'] });
  await s.savedReports.add(admin.id, 'Top countries', { dims: ['COUNTRY_NAME'], metrics: ['CLICKS', 'IMPRESSIONS'] });
  const list = await s.savedReports.list(admin.id); assert.equal(list.length, 1, 'saving the same name updates it'); assert.deepEqual(list[0].config.metrics, ['CLICKS', 'IMPRESSIONS']);
  assert.equal((await s.savedReports.list(OTHER)).length, 0, 'saved reports are private');
  assert.equal(await s.savedReports.remove(OTHER, r1.id), false, 'cannot delete another person\'s report');
  assert.equal(await s.savedReports.remove(admin.id, r1.id), true); assert.equal((await s.savedReports.list(admin.id)).length, 0);

  console.log('All store tests passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
