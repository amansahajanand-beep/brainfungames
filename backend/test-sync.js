// Stored-data tests (in-memory PostgreSQL, no server needed). Run: node test-sync.js
// Main idea: whatever the database answers must equal what the source (here the seeded demo data) answers directly.
process.env.NODE_ENV = 'test';
const os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'adsense-sync-test-'));
process.env.PUBLISHER_BACKFILL_PAUSE_MS = '0';
for (const k of ['GOOGLE_CLIENT_ID', 'ADSENSE_ACCOUNT', 'PG_HOST', 'PG_DATABASE', 'DATABASE_URL']) delete process.env[k];

const { createPgMemPool } = require('./test-helpers/pgmem');
const db = require('./lib/db'), wh = require('./lib/warehouse'), adsense = require('./lib/adsense'), svc = require('./lib/sync/service');
const dates = require('./lib/dates'), scheduler = require('./lib/sync/scheduler');
const SITE = 'OWNED_SITE_DOMAIN_NAME';

const near = (a, b) => Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(b));
function sameReport(label, got, want, dims, metrics) {
  const key = (r) => dims.map((d) => r[d]).join('|');
  const g = new Map(got.rows.map((r) => [key(r), r])), w = new Map(want.rows.map((r) => [key(r), r]));
  assert.deepEqual([...g.keys()].sort(), [...w.keys()].sort(), `${label}: same groups`);
  for (const [k, wr] of w) for (const m of metrics) assert(near(g.get(k)[m], wr[m]), `${label}: ${m} for ${k} (${g.get(k)[m]} vs ${wr[m]})`);
  for (const m of metrics) assert(near(got.totals[m], want.totals[m]), `${label}: total ${m} (${got.totals[m]} vs ${want.totals[m]})`);
}

(async () => {
  db.setPool(createPgMemPool());
  assert.equal(await db.init(), true, 'schema applies');
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM schema_migrations')).rows[0].n, 1);
  assert.equal(await db.init(), true); // starting again changes nothing
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM adsense_accounts')).rows[0].n, 1, 'demo account exists once');

  // ---- nothing stored yet: the planner must not answer
  const today = dates.todayInTZ(), start30 = dates.shiftYMD(today, -29);
  const base = { start: start30, end: today, filters: [] };
  assert.equal(await wh.tryServe({ ...base, metrics: ['CLICKS'], dimensions: [] }, 'demo'), null, 'no data stored, no answer');

  // ---- hourly job
  const t = await svc.syncToday();
  assert(t.grain > 0 && t.dim > 0, 'today synced grain + breakdown rows');
  assert(!(await svc.status()).backfill.done);
  const again = await svc.syncToday(); assert.equal(again.grain, t.grain, 'running it again replaces, never duplicates');
  const nDaily = (await db.query('SELECT COUNT(*) AS n FROM fact_daily')).rows[0].n; assert(Number(nDaily) >= 2, 'daily rollup rebuilt');

  // ---- the 30-day window (also what makes the stored range "complete")
  await svc.syncRecent();
  const st = await svc.status();
  assert.equal(st.stored, true); assert(st.lastRecentSyncAt && st.lastTodaySyncAt); assert.equal(st.backfill.coveredFrom, start30);
  assert(st.runs.length >= 3 && st.runs.every((r) => r.status === 'ok'), 'runs are logged');

  // ---- stored answers == source answers, for many report shapes
  const M = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS', 'IMPRESSIONS_CTR', 'COST_PER_CLICK', 'PAGE_VIEWS_RPM', 'IMPRESSIONS_RPM', 'AD_REQUESTS_COVERAGE'];
  const shapes = [
    ['totals only', [], []], ['by day', ['DATE'], []], ['by week', ['WEEK'], []], ['by month', ['MONTH'], []], ['by site', [SITE], []], ['by country', ['COUNTRY_NAME'], []], ['by device', ['PLATFORM_TYPE_NAME'], []],
    ['site x country', [SITE, 'COUNTRY_NAME'], []], ['day x site', ['DATE', SITE], []], ['week x device', ['WEEK', 'PLATFORM_TYPE_NAME'], []],
    ['country equals India', ['DATE'], [{ dimension: 'COUNTRY_NAME', operator: 'EQUALS', value: 'India' }]],
    ['country contains "in"', ['COUNTRY_NAME'], [{ dimension: 'COUNTRY_NAME', operator: 'CONTAINS', value: 'in' }]],
    ['country not United States', ['COUNTRY_NAME'], [{ dimension: 'COUNTRY_NAME', operator: 'NOT_EQUALS', value: 'United States' }]],
    ['country regex', ['COUNTRY_NAME'], [{ dimension: 'COUNTRY_NAME', operator: 'REGEX', value: '^(India|Canada)$' }]],
    ['two sites (OR)', ['DATE'], [{ dimension: SITE, operator: 'EQUALS', value: 'newsdaily.example' }, { dimension: SITE, operator: 'EQUALS', value: 'techbuzz.example' }]],
    ['site + country filters (AND)', ['PLATFORM_TYPE_NAME'], [{ dimension: SITE, operator: 'EQUALS', value: 'gamezone.example' }, { dimension: 'COUNTRY_NAME', operator: 'EQUALS', value: 'India' }]],
  ];
  for (const [label, dims, filters] of shapes) {
    const req = { ...base, metrics: M, dimensions: dims, filters };
    const got = await wh.tryServe(req, 'demo'); assert(got, `${label}: answered from the database`); assert.equal(got.source, 'database');
    sameReport(label, got, await adsense.fetchSource(req), dims, M);
  }
  const M2 = ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'IMPRESSIONS_RPM'];  // no page views per ad unit
  for (const kind of ['AD_UNIT_NAME', 'AD_FORMAT_NAME', 'PRODUCT_NAME', 'CUSTOM_CHANNEL_NAME']) {
    for (const [label, dims, filters] of [[`by ${kind}`, [kind], []], [`day x ${kind}`, ['DATE', kind], []], [`site x ${kind}`, [SITE, kind], []], [`${kind} for one site`, [kind], [{ dimension: SITE, operator: 'EQUALS', value: 'recipes.example' }]]]) {
      const req = { ...base, metrics: M2, dimensions: dims, filters }, got = await wh.tryServe(req, 'demo');
      assert(got, `${label}: answered from the database`); sameReport(label, got, await adsense.fetchSource(req), dims, M2);
    }
  }
  // what the stored data cannot answer exactly must be left to the source
  const none = [['page views per ad unit', ['PAGE_VIEWS'], ['AD_UNIT_NAME'], []], ['country x ad unit', ['CLICKS'], ['COUNTRY_NAME', 'AD_UNIT_NAME'], []], ['two breakdown kinds', ['CLICKS'], ['AD_UNIT_NAME', 'PRODUCT_NAME'], []],
    ['Active View metric', ['ACTIVE_VIEW_VIEWABILITY'], ['DATE'], []], ['filter on date', ['CLICKS'], ['DATE'], [{ dimension: 'DATE', operator: 'EQUALS', value: today }]], ['page url', ['CLICKS'], ['PAGE_URL'], []]];
  for (const [label, metrics, dims, filters] of none) assert.equal(await wh.tryServe({ ...base, metrics, dimensions: dims, filters }, 'demo'), null, `${label}: falls back to the source`);
  await assert.rejects(wh.tryServe({ ...base, metrics: ['CLICKS'], dimensions: ['COUNTRY_NAME'], filters: [{ dimension: 'COUNTRY_NAME', operator: 'REGEX', value: '(' }] }, 'demo'), (e) => e.status === 400, 'invalid regex is a 400, not a crash');

  // ---- how far back is stored: older requests go to the source until the backfill reaches them
  assert.equal(await wh.tryServe({ start: dates.shiftYMD(start30, -5), end: today, metrics: ['CLICKS'], dimensions: [], filters: [] }, 'demo'), null, 'older than the stored window: not answered yet');

  // ---- backfill walks back through history (fast fake source: data only in the last 70 days, so it must stop by itself)
  const realSource = adsense.fetchSource, firstDay = dates.shiftYMD(today, -69);
  let fakeScale = 1;
  adsense.fetchSource = async ({ start, end, dimensions, metrics }) => {
    const rows = [];
    for (let d = start < firstDay ? firstDay : start; d <= end && d <= today; d = dates.shiftYMD(d, 1)) {
      const r = Object.fromEntries(dimensions.map((x) => [x, x === 'DATE' ? d : x === SITE ? 'newsdaily.example' : x === 'COUNTRY_NAME' ? 'India' : x === 'PLATFORM_TYPE_NAME' ? 'Mobile' : 'Unit A']));
      metrics.forEach((m) => { r[m] = m === 'ESTIMATED_EARNINGS' ? 2 * fakeScale : 10 * fakeScale; });
      rows.push(r);
    }
    return { rows, totals: null, currency: 'USD' };
  };
  // fresh account so the fake data does not mix with the demo rows
  await db.query("UPDATE adsense_accounts SET publisher_id = 'demo-real' WHERE publisher_id = 'demo'");
  const hourly = await svc.syncToday(); assert.equal(hourly.grain, 2, 'two days (yesterday + today) x one row');
  process.env.PUBLISHER_BACKFILL_EMPTY_STOP = '2'; process.env.PUBLISHER_BACKFILL_CHUNK_DAYS = '31';
  let r = await svc.backfillTick({ untilDone: true });
  assert.equal(r.done, true, 'backfill stops by itself after empty chunks'); // recent window (30d) -> chunks to day 70 -> 2 empty chunks
  let s2 = await svc.status();
  assert(s2.backfill.done && s2.backfill.rowsTotal >= 39, 'backfill counted rows'); assert.equal(s2.firstDate, firstDay, 'stored from the first day with data');
  assert.equal((await svc.backfillTick({ untilDone: true })).done, true, 'once complete it is a cheap no-op');
  const all = await wh.tryServe({ start: dates.shiftYMD(today, -400), end: today, metrics: ['ESTIMATED_EARNINGS', 'CLICKS'], dimensions: [], filters: [] }, 'demo');
  assert(all, 'complete history: even very old ranges are answered from the database'); assert(near(all.totals.ESTIMATED_EARNINGS, 70 * 2), `70 days x 2 earned (${all.totals.ESTIMATED_EARNINGS})`);

  // ---- the hourly job replaces what it re-reads (AdSense revises recent numbers; vanished rows must vanish)
  fakeScale = 3; await svc.syncToday();
  const rev = await wh.tryServe({ start: dates.shiftYMD(today, -1), end: today, metrics: ['ESTIMATED_EARNINGS'], dimensions: ['DATE'], filters: [] }, 'demo');
  assert.deepEqual(rev.rows.map((x) => x.ESTIMATED_EARNINGS), [6, 6], 'yesterday and today picked up the new numbers');
  const older = await wh.tryServe({ start: dates.shiftYMD(today, -5), end: dates.shiftYMD(today, -3), metrics: ['ESTIMATED_EARNINGS'], dimensions: ['DATE'], filters: [] }, 'demo');
  assert.deepEqual(older.rows.map((x) => x.ESTIMATED_EARNINGS), [2, 2, 2], 'days outside the hourly window are untouched');

  // ---- one job at a time, same job shared
  const [a, b] = await Promise.all([svc.syncToday(), svc.syncToday()]); assert.strictEqual(a, b, 'a job asked twice while queued runs once');
  // a failing source is recorded, not swallowed, and the stored data survives
  adsense.fetchSource = async () => { throw new Error('AdSense said no'); };
  await assert.rejects(svc.syncToday(), /AdSense said no/);
  s2 = await svc.status(); assert.match(s2.lastTodayError, /said no/); assert.equal(s2.runs[0].status, 'failed');
  assert(await wh.tryServe({ start: today, end: today, metrics: ['CLICKS'], dimensions: [], filters: [] }, 'demo'), 'data still served after a failed sync');
  adsense.fetchSource = realSource;
  await svc.syncToday(); assert.equal((await svc.status()).lastTodayError, null, 'error clears after a good run');

  // ---- manual range + validation
  assert(svc.checkRange('2026-01-02', '2026-01-01') && svc.checkRange('nope', '2026-01-01') && svc.checkRange('2020-01-01', '2026-01-01'), 'bad ranges rejected');
  assert.equal(svc.checkRange('2026-01-01', '2026-01-31'), null);
  assert.equal((await svc.resetBackfill()).reset, true); assert.equal((await svc.status()).backfill.done, false, 'reset restarts the walk');

  // ---- scheduler wiring (cron expressions are valid, off without a database, stoppable)
  process.env.SYNC_BOOT_BACKFILL_DELAY_MS = '600000';
  const c = svc.crons(); assert.equal(c.today, '20 * * * *'); assert.equal(c.recent, '15 4 * * *'); assert.equal(c.backfill, '*/10 * * * *');
  const sc = scheduler.start(); assert.equal(sc.enabled, true); assert.equal(scheduler.isRunning(), true); scheduler.stop(); assert.equal(scheduler.isRunning(), false);
  process.env.SYNC_TODAY_CRON = 'not a cron'; assert.throws(() => scheduler.start(), /Invalid cron/); delete process.env.SYNC_TODAY_CRON;

  console.log('All stored-data tests passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
