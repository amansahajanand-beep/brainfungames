// Checks the stored data against the source (live AdSense, or the demo data): for many report shapes the database must give
// exactly what the source gives. Read-only. Use it after the first backfill, and any time you suspect a gap.
//   npm run verify              last 30 days
//   npm run verify -- 400       last 400 days
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* no .env */ }
const db = require('../lib/db'), wh = require('../lib/warehouse'), adsense = require('../lib/adsense'), dates = require('../lib/dates');
const SITE = process.env.SCOPE_DIMENSION || 'OWNED_SITE_DOMAIN_NAME';
const M = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS', 'IMPRESSIONS_CTR', 'COST_PER_CLICK', 'PAGE_VIEWS_RPM', 'IMPRESSIONS_RPM', 'AD_REQUESTS_COVERAGE'];
const M2 = ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'IMPRESSIONS_RPM'];
const near = (a, b) => Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(b));

(async () => {
  const days = Math.min(800, Math.max(1, parseInt(process.argv[2], 10) || 30));
  if (!(await db.init())) { console.error('Database not available: ' + (db.status().error || 'configure PG_* in .env')); process.exit(1); }
  const end = dates.todayInTZ(), base = { start: dates.shiftYMD(end, -(days - 1)), end, filters: [] };
  const pid = adsense.publisherId();
  const shapes = [['totals', M, [], []], ['by day', M, ['DATE'], []], ['by week', M, ['WEEK'], []], ['by month', M, ['MONTH'], []], ['by site', M, [SITE], []], ['by country', M, ['COUNTRY_NAME'], []], ['by device', M, ['PLATFORM_TYPE_NAME'], []],
    ['site x country', M, [SITE, 'COUNTRY_NAME'], []], ['day x site', M, ['DATE', SITE], []], ['week x device', M, ['WEEK', 'PLATFORM_TYPE_NAME'], []],
    ['country equals India', M, ['DATE'], [{ dimension: 'COUNTRY_NAME', operator: 'EQUALS', value: 'India' }]], ['country contains "in"', M, ['COUNTRY_NAME'], [{ dimension: 'COUNTRY_NAME', operator: 'CONTAINS', value: 'in' }]],
    ['country regex', M, ['COUNTRY_NAME'], [{ dimension: 'COUNTRY_NAME', operator: 'REGEX', value: '^(India|Canada)$' }]], ['country not US', M, ['COUNTRY_NAME'], [{ dimension: 'COUNTRY_NAME', operator: 'NOT_EQUALS', value: 'United States' }]],
    ...['AD_UNIT_NAME', 'AD_FORMAT_NAME', 'PRODUCT_NAME', 'CUSTOM_CHANNEL_NAME'].flatMap((k) => [[`by ${k}`, M2, [k], []], [`day x ${k}`, M2, ['DATE', k], []], [`site x ${k}`, M2, [SITE, k], []]])];
  let bad = 0, skipped = 0;
  for (const [label, metrics, dims, filters] of shapes) {
    const req = { ...base, metrics, dimensions: dims, filters };
    const got = await wh.tryServe(req, pid);
    if (!got) { skipped++; console.log(`skip   ${label}: not stored for this period`); continue; }
    const want = await adsense.fetchSource(req), key = (r) => dims.map((d) => r[d]).join('|');
    const g = new Map(got.rows.map((r) => [key(r), r])), w = new Map(want.rows.map((r) => [key(r), r]));
    const problems = [];
    for (const k of new Set([...g.keys(), ...w.keys()])) {
      if (!g.has(k) || !w.has(k)) { problems.push(`group "${k}" ${g.has(k) ? 'only in the database' : 'missing from the database'}`); continue; }
      for (const m of metrics) if (!near(g.get(k)[m], w.get(k)[m])) problems.push(`${k} ${m}: stored ${g.get(k)[m]} vs source ${w.get(k)[m]}`);
    }
    for (const m of metrics) if (!near(got.totals[m], want.totals[m])) problems.push(`total ${m}: stored ${got.totals[m]} vs source ${want.totals[m]}`);
    if (problems.length) { bad++; console.log(`DIFF   ${label}: ${problems.length} difference(s), e.g. ${problems[0]}`); } else console.log(`ok     ${label} (${got.rows.length} rows)`);
  }
  console.log(`\n${shapes.length - bad - skipped} of ${shapes.length} report shapes identical to the source for ${base.start} -> ${base.end}${skipped ? `, ${skipped} not stored for that period` : ''}${bad ? `, ${bad} DIFFER` : ''}.`);
  await db.close(); process.exit(bad ? 1 : 0);
})().catch(async (e) => { console.error('Failed:', e.message); await db.close(); process.exit(1); });
