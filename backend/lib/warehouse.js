// The stored AdSense numbers (tables in db/schema.sql, group C and D): writers used by the sync, and the planner that
// answers a report request from the database when, and only when, the stored data can answer it exactly.
// Anything it cannot answer exactly (other dimensions, page views per ad unit, Active View ...) falls back to the source.
const crypto = require('crypto');
const db = require('./db');
const { SCOPE_DIMENSION } = require('./catalog');

const SITE = SCOPE_DIMENSION;
const TIME = { DATE: true, WEEK: true, MONTH: true };
const KIND_OF = { AD_UNIT_NAME: 'AD_UNIT', AD_FORMAT_NAME: 'AD_FORMAT', PRODUCT_NAME: 'PRODUCT', CUSTOM_CHANNEL_NAME: 'CUSTOM_CHANNEL' };
const EXTRA = (process.env.SYNC_DIM_KINDS || Object.keys(KIND_OF).join(',')).split(',').map((s) => s.trim()).filter((k) => KIND_OF[k]);
const BASES = ['earnings', 'page_views', 'impressions', 'clicks', 'ad_requests', 'matched_ad_requests', 'individual_ad_impressions'];

const num = (v) => Number(v) || 0;
const round6 = (x) => Math.round(x * 1e6) / 1e6;
// DATE arrives as 'YYYY-MM-DD' from pg (see db.js); the in-memory test database hands back Date objects
const ymd = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const div = (a, b) => (b ? a / b : 0);

// every metric the store can answer: the base columns it needs, and how to compute it from sums
const METRIC = {
  ESTIMATED_EARNINGS: [['earnings'], (s) => s.earnings], PAGE_VIEWS: [['page_views'], (s) => s.page_views], IMPRESSIONS: [['impressions'], (s) => s.impressions],
  CLICKS: [['clicks'], (s) => s.clicks], AD_REQUESTS: [['ad_requests'], (s) => s.ad_requests], MATCHED_AD_REQUESTS: [['matched_ad_requests'], (s) => s.matched_ad_requests],
  INDIVIDUAL_AD_IMPRESSIONS: [['individual_ad_impressions'], (s) => s.individual_ad_impressions],
  PAGE_VIEWS_RPM: [['earnings', 'page_views'], (s) => div(s.earnings, s.page_views) * 1000], IMPRESSIONS_RPM: [['earnings', 'impressions'], (s) => div(s.earnings, s.impressions) * 1000],
  IMPRESSIONS_CTR: [['clicks', 'impressions'], (s) => div(s.clicks, s.impressions)], COST_PER_CLICK: [['earnings', 'clicks'], (s) => div(s.earnings, s.clicks)],
  AD_REQUESTS_COVERAGE: [['matched_ad_requests', 'ad_requests'], (s) => div(s.matched_ad_requests, s.ad_requests)],
  AD_REQUESTS_CTR: [['clicks', 'ad_requests'], (s) => div(s.clicks, s.ad_requests)], AD_REQUESTS_RPM: [['earnings', 'ad_requests'], (s) => div(s.earnings, s.ad_requests) * 1000],
  MATCHED_AD_REQUESTS_CTR: [['clicks', 'matched_ad_requests'], (s) => div(s.clicks, s.matched_ad_requests)], MATCHED_AD_REQUESTS_RPM: [['earnings', 'matched_ad_requests'], (s) => div(s.earnings, s.matched_ad_requests) * 1000],
  INDIVIDUAL_AD_IMPRESSIONS_CTR: [['clicks', 'individual_ad_impressions'], (s) => div(s.clicks, s.individual_ad_impressions)],
  INDIVIDUAL_AD_IMPRESSIONS_RPM: [['earnings', 'individual_ad_impressions'], (s) => div(s.earnings, s.individual_ad_impressions) * 1000],
};
function metricsFrom(sums, metrics) {
  const s = {}; BASES.forEach((k) => { s[k] = num(sums[k]); });
  const o = {}; metrics.forEach((m) => { o[m] = round6(METRIC[m][1](s)); }); return o;
}

/* =========================== accounts, sites, dimension values =========================== */
async function ensureAccount({ publisherId, displayName = null, email = null, currency = null, isDemo = false }) {
  const cur = (await db.query('SELECT id, display_name, google_email, currency FROM adsense_accounts WHERE publisher_id = $1', [publisherId])).rows[0];
  if (!cur) {
    const id = crypto.randomUUID();
    await db.query('INSERT INTO adsense_accounts (id, publisher_id, display_name, currency, is_demo, google_email, connected_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [id, publisherId, displayName, currency || 'USD', isDemo, email, isDemo ? null : new Date().toISOString()]);
    return { id, publisherId };
  }
  if ((displayName && displayName !== cur.display_name) || (email && email !== cur.google_email) || (currency && currency.trim() !== (cur.currency || '').trim())) {
    await db.query('UPDATE adsense_accounts SET display_name = $2, google_email = $3, currency = $4, updated_at = now() WHERE id = $1',
      [cur.id, displayName || cur.display_name, email || cur.google_email, currency || cur.currency]);
  }
  return { id: cur.id, publisherId };
}
const accountByPublisher = async (publisherId) => { const r = (await db.query('SELECT id, currency FROM adsense_accounts WHERE publisher_id = $1', [publisherId])).rows[0]; return r ? { id: r.id, currency: (r.currency || 'USD').trim() } : null; };

async function insertMany(client, table, cols, rows, tail = '') {
  const per = Math.max(1, Math.floor(30000 / cols.length));
  for (let i = 0; i < rows.length; i += per) {
    const slice = rows.slice(i, i + per), params = [];
    const values = slice.map((r) => '(' + cols.map((k) => { params.push(r[k]); return '$' + params.length; }).join(',') + ')').join(',');
    await client.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${values} ${tail}`, params);
  }
  return rows.length;
}
async function siteIds(accountId, domains) {
  const read = async () => new Map((await db.query('SELECT id, domain FROM sites WHERE account_id = $1', [accountId])).rows.map((r) => [r.domain, r.id]));
  let map = await read();
  const missing = [...new Set(domains)].filter((d) => !map.has(d));
  if (missing.length) { await insertMany({ query: db.query }, 'sites', ['id', 'account_id', 'domain'], missing.map((d) => ({ id: crypto.randomUUID(), account_id: accountId, domain: d })), 'ON CONFLICT (account_id, domain) DO NOTHING'); map = await read(); }
  return map;
}
// entries: [{ kind, name, code }]  ->  Map("KIND|name" -> id)
async function dimIds(accountId, entries) {
  const key = (k, n) => k + '|' + n;
  const read = async () => new Map((await db.query('SELECT id, kind, name FROM dim_values WHERE account_id = $1', [accountId])).rows.map((r) => [key(r.kind, r.name), Number(r.id)]));
  let map = await read();
  const seen = new Set(), missing = [];
  for (const e of entries) { const k = key(e.kind, e.name); if (!map.has(k) && !seen.has(k)) { seen.add(k); missing.push({ account_id: accountId, kind: e.kind, code: e.code || '', name: e.name }); } }
  if (missing.length) { await insertMany({ query: db.query }, 'dim_values', ['account_id', 'kind', 'code', 'name'], missing, 'ON CONFLICT (account_id, kind, name) DO NOTHING'); map = await read(); }
  return map;
}

/* =========================== writing a date range =========================== */
const FACT_COLS = BASES;
const GRAIN_COLS = ['account_id', 'report_date', 'site_id', 'country_id', 'platform_id', ...FACT_COLS];
const DIM_COLS = ['account_id', 'report_date', 'site_id', 'dim_kind', 'value_id', ...FACT_COLS.filter((c) => c !== 'page_views')];
const SUMS = FACT_COLS.map((c) => `SUM(${c})`).join(', ');

// grain: [{ date, site, country, platform, ...bases }]   dims: { AD_UNIT: [{ date, site, name, ...bases }], ... }
// Replaces everything stored for the range (AdSense revises recent days, so vanished rows must vanish here too) and
// rebuilds the two rollup tables from the grain in the same transaction.
async function writeRange(accountId, start, end, grain, dims) {
  const sites = await siteIds(accountId, [...grain.map((r) => r.site), ...Object.values(dims).flat().map((r) => r.site)]);
  const names = [];
  grain.forEach((r) => { names.push({ kind: 'COUNTRY', name: r.country }, { kind: 'PLATFORM', name: r.platform }); });
  Object.entries(dims).forEach(([kind, rows]) => rows.forEach((r) => names.push({ kind, name: r.name })));
  const ids = await dimIds(accountId, names);
  const g = grain.map((r) => ({ account_id: accountId, report_date: r.date, site_id: sites.get(r.site), country_id: ids.get('COUNTRY|' + r.country), platform_id: ids.get('PLATFORM|' + r.platform), ...Object.fromEntries(FACT_COLS.map((c) => [c, r[c] || 0])) }));
  const range = [accountId, start, end];
  return db.tx(async (c) => {
    await c.query('DELETE FROM fact_grain_daily WHERE account_id = $1 AND report_date BETWEEN $2::date AND $3::date', range);
    await insertMany(c, 'fact_grain_daily', GRAIN_COLS, g);
    await c.query('DELETE FROM fact_site_daily WHERE account_id = $1 AND report_date BETWEEN $2::date AND $3::date', range);
    await c.query(`INSERT INTO fact_site_daily (account_id, report_date, site_id, ${FACT_COLS.join(', ')}) SELECT account_id, report_date, site_id, ${SUMS} FROM fact_grain_daily WHERE account_id = $1 AND report_date BETWEEN $2::date AND $3::date GROUP BY account_id, report_date, site_id`, range);
    await c.query('DELETE FROM fact_daily WHERE account_id = $1 AND report_date BETWEEN $2::date AND $3::date', range);
    await c.query(`INSERT INTO fact_daily (account_id, report_date, ${FACT_COLS.join(', ')}) SELECT account_id, report_date, ${SUMS} FROM fact_grain_daily WHERE account_id = $1 AND report_date BETWEEN $2::date AND $3::date GROUP BY account_id, report_date`, range);
    let d = 0;
    for (const [kind, rows] of Object.entries(dims)) {
      await c.query('DELETE FROM fact_dim_daily WHERE account_id = $1 AND dim_kind = $4 AND report_date BETWEEN $2::date AND $3::date', [...range, kind]);
      d += await insertMany(c, 'fact_dim_daily', DIM_COLS, rows.map((r) => ({ account_id: accountId, report_date: r.date, site_id: sites.get(r.site), dim_kind: kind, value_id: ids.get(kind + '|' + r.name), ...Object.fromEntries(DIM_COLS.slice(5).map((k) => [k, r[k] || 0])) })));
    }
    // site first/last seen, for the site pickers
    await c.query(`UPDATE sites SET first_seen = CASE WHEN first_seen IS NULL OR first_seen > $2::date THEN $2::date ELSE first_seen END, last_seen = CASE WHEN last_seen IS NULL OR last_seen < $3::date THEN $3::date ELSE last_seen END WHERE account_id = $1 AND id IN (SELECT DISTINCT site_id FROM fact_grain_daily WHERE account_id = $1 AND report_date BETWEEN $2::date AND $3::date)`, range);
    return { grain: g.length, dim: d };
  });
}

/* =========================== sync bookkeeping =========================== */
const STATE_COLS = 'cursor_date, covered_from, backfill_done, empty_streak, fail_streak, rows_total, last_error, last_today_sync_at, last_today_error, last_recent_sync_at, updated_at';
async function getState(accountId) {
  const r = (await db.query(`SELECT ${STATE_COLS} FROM sync_state WHERE account_id = $1`, [accountId])).rows[0];
  return r ? { ...r, cursor_date: ymd(r.cursor_date), covered_from: ymd(r.covered_from), rows_total: num(r.rows_total) } : null;
}
async function ensureState(accountId, cursorDate) {
  if (!(await getState(accountId))) await db.query('INSERT INTO sync_state (account_id, cursor_date) VALUES ($1, $2) ON CONFLICT (account_id) DO NOTHING', [accountId, cursorDate]);
  return getState(accountId);
}
const STATE_FIELDS = ['cursor_date', 'covered_from', 'backfill_done', 'empty_streak', 'fail_streak', 'rows_total', 'last_error', 'last_today_sync_at', 'last_today_error', 'last_recent_sync_at'];
async function saveState(accountId, patch) {
  const keys = STATE_FIELDS.filter((k) => patch[k] !== undefined);
  if (!keys.length) return;
  await db.query(`UPDATE sync_state SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE account_id = $1`, [accountId, ...keys.map((k) => patch[k])]);
}
async function startRun(accountId, job, start, end) { return (await db.query('INSERT INTO sync_runs (account_id, job, start_date, end_date, status) VALUES ($1, $2, $3, $4, $5) RETURNING id', [accountId, job, start, end, 'running'])).rows[0].id; }
async function finishRun(accountId, id, { status, grain = 0, dim = 0, error = null }) {
  await db.query('UPDATE sync_runs SET status = $2, rows_grain = $3, rows_dim = $4, error = $5, finished_at = now() WHERE id = $1', [id, status, grain, dim, error ? String(error).slice(0, 500) : null]);
  await db.query('DELETE FROM sync_runs WHERE account_id = $1 AND id < $2', [accountId, Number(id) - 300]); // keep the log short
}
async function recentRuns(accountId, limit = 20) {
  return (await db.query('SELECT id, job, start_date, end_date, status, rows_grain, rows_dim, error, started_at, finished_at FROM sync_runs WHERE account_id = $1 ORDER BY id DESC LIMIT $2', [accountId, limit]))
    .rows.map((r) => ({ ...r, start_date: ymd(r.start_date), end_date: ymd(r.end_date) }));
}
async function counts(accountId) {
  const g = (await db.query('SELECT COUNT(*) AS n FROM fact_grain_daily WHERE account_id = $1', [accountId])).rows[0];
  const d = (await db.query('SELECT COUNT(*) AS n FROM fact_dim_daily WHERE account_id = $1', [accountId])).rows[0];
  const t = (await db.query('SELECT COUNT(*) AS n, MIN(report_date) AS first_d, MAX(report_date) AS last_d FROM fact_daily WHERE account_id = $1', [accountId])).rows[0];
  return { grainRows: num(g.n), dimRows: num(d.n), days: num(t.n), firstDate: ymd(t.first_d), lastDate: ymd(t.last_d) };
}

/* =========================== planner: which table answers a request =========================== */
// -> { table, kind, joins:{site,country,platform,value} } when the stored data answers it exactly, otherwise null
function plan({ metrics, dimensions, filters }) {
  if (!metrics.length || metrics.some((m) => !METRIC[m])) return null;
  const fDims = filters.map((f) => f.dimension);
  if (fDims.some((d) => TIME[d])) return null;
  const all = [...dimensions, ...fDims];
  const extras = [...new Set(all.filter((d) => EXTRA.includes(d)))];
  const need = new Set(metrics.flatMap((m) => METRIC[m][0]));
  const has = (d) => all.includes(d);
  if (extras.length > 1) return null;
  if (extras.length === 1) {
    const X = extras[0];
    if (need.has('page_views')) return null; // AdSense has no page views per ad unit, so none are stored
    if (!dimensions.every((d) => TIME[d] || d === SITE || d === X) || !fDims.every((d) => d === SITE || d === X)) return null;
    return { table: 'fact_dim_daily', kind: KIND_OF[X], X, joins: { site: has(SITE), value: true } };
  }
  const grainOnly = has('COUNTRY_NAME') || has('PLATFORM_TYPE_NAME');
  if (!dimensions.every((d) => TIME[d] || d === SITE || d === 'COUNTRY_NAME' || d === 'PLATFORM_TYPE_NAME') || !fDims.every((d) => d === SITE || d === 'COUNTRY_NAME' || d === 'PLATFORM_TYPE_NAME')) return null;
  if (grainOnly) return { table: 'fact_grain_daily', joins: { site: has(SITE), country: has('COUNTRY_NAME'), platform: has('PLATFORM_TYPE_NAME') } };
  if (has(SITE)) return { table: 'fact_site_daily', joins: { site: true } };
  return { table: 'fact_daily', joins: {} };
}

const WEEK_EXPR = '(f.report_date - (extract(isodow from f.report_date)::int - 1))';
const MONTH_EXPR = '(extract(year from f.report_date) * 100 + extract(month from f.report_date))';
function dimExpr(p, dim) {
  if (dim === 'DATE') return 'f.report_date'; if (dim === 'WEEK') return WEEK_EXPR; if (dim === 'MONTH') return MONTH_EXPR;
  if (dim === SITE) return 's.domain'; if (dim === 'COUNTRY_NAME') return 'c.name'; if (dim === 'PLATFORM_TYPE_NAME') return 'p.name'; return 'x.name';
}
const likeEscape = (s) => String(s).replace(/[\\%_]/g, (c) => '\\' + c);
function filterSql(p, filters, params) {
  const byDim = {}; filters.forEach((f) => (byDim[f.dimension] ||= []).push(f));
  const out = [];
  for (const [dim, list] of Object.entries(byDim)) {
    const col = dimExpr(p, dim), pos = [], neg = [];
    for (const f of list) {
      let sql;
      if (f.operator === 'CONTAINS' || f.operator === 'NOT_CONTAINS') { params.push('%' + likeEscape(f.value) + '%'); sql = `${col} ${f.operator === 'CONTAINS' ? '' : 'NOT '}ILIKE $${params.length}`; }
      else { params.push(String(f.value)); const n = `$${params.length}`; sql = { EQUALS: `${col} = ${n}`, NOT_EQUALS: `${col} <> ${n}`, REGEX: `${col} ~* ${n}`, NOT_REGEX: `${col} !~* ${n}` }[f.operator]; }
      (/^NOT_/.test(f.operator) ? neg : pos).push(sql);
    }
    const parts = []; if (pos.length) parts.push('(' + pos.join(' OR ') + ')'); parts.push(...neg); // same-dimension positives are OR'ed (AdSense semantics)
    out.push(parts.join(' AND '));
  }
  return out;
}
const pad2 = (n) => String(n).padStart(2, '0');
function cell(dim, v) {
  if (v == null) return '';
  if (dim === 'DATE' || dim === 'WEEK') return ymd(v);
  if (dim === 'MONTH') { const n = Math.round(Number(v)); return `${Math.floor(n / 100)}-${pad2(n % 100)}`; }
  return String(v);
}

async function runPlan(p, accountId, { start, end, metrics, dimensions, filters }) {
  const need = [...new Set(metrics.flatMap((m) => METRIC[m][0]))];
  const params = [accountId, start, end];
  const joins = [], where = ['f.account_id = $1', 'f.report_date BETWEEN $2::date AND $3::date'];
  if (p.joins.site) joins.push('JOIN sites s ON s.id = f.site_id');
  if (p.joins.country) joins.push('JOIN dim_values c ON c.id = f.country_id');
  if (p.joins.platform) joins.push('JOIN dim_values p ON p.id = f.platform_id');
  if (p.joins.value) joins.push('JOIN dim_values x ON x.id = f.value_id');
  if (p.kind) { params.push(p.kind); where.push(`f.dim_kind = $${params.length}`); }
  where.push(...filterSql(p, filters, params));
  const from = `FROM ${p.table} f ${joins.join(' ')} WHERE ${where.join(' AND ')}`, sums = need.map((b) => `SUM(f.${b}) AS ${b}`).join(', ');
  const exprs = dimensions.map((d) => dimExpr(p, d));
  try {
    const grouped = exprs.length ? (await db.query(`SELECT ${exprs.map((e, i) => `${e} AS d${i}`).join(', ')}, ${sums} ${from} GROUP BY ${exprs.join(', ')} ORDER BY ${exprs.join(', ')}`, params)).rows : null;
    const tot = (await db.query(`SELECT ${sums} ${from}`, params)).rows[0] || {};
    const rows = grouped ? grouped.map((r) => { const o = {}; dimensions.forEach((d, i) => { o[d] = cell(d, r['d' + i]); }); return Object.assign(o, metricsFrom(r, metrics)); }) : [metricsFrom(tot, metrics)];
    return { rows, totals: metricsFrom(tot, metrics) };
  } catch (e) {
    if (/^2201[B-Z]|^2200/.test(String(e.code || '')) || /regular expression|invalid regexp/i.test(e.message)) { const x = new Error('A filter contains an invalid regular expression'); x.status = 400; throw x; }
    throw e;
  }
}

// the account the request is about is passed in; null when there is nothing stored (or not yet complete enough) for it
let covCache = new Map();
async function coverage(accountId) {
  const hit = covCache.get(accountId); if (hit && Date.now() - hit.t < 5000) return hit.v;
  const v = await getState(accountId); covCache.set(accountId, { t: Date.now(), v }); return v;
}
const forgetCoverage = () => covCache.clear();
async function tryServe(req, publisherId) {
  if (!db.isReady()) return null;
  const p = plan(req); if (!p) return null;
  const acct = await accountByPublisher(publisherId); if (!acct) return null;
  const st = await coverage(acct.id);
  if (!st || !(st.backfill_done || (st.covered_from && req.start >= st.covered_from))) return null; // older days are not stored yet
  const out = await runPlan(p, acct.id, req);
  return { ...out, currency: acct.currency, source: 'database', dataAsOf: st.last_today_sync_at ? new Date(st.last_today_sync_at).toISOString() : st.last_recent_sync_at ? new Date(st.last_recent_sync_at).toISOString() : null };
}

module.exports = { EXTRA, KIND_OF, BASES, METRIC, ymd, plan, tryServe, forgetCoverage, ensureAccount, accountByPublisher, siteIds, dimIds, writeRange, getState, ensureState, saveState, startRun, finishRun, recentRuns, counts };
