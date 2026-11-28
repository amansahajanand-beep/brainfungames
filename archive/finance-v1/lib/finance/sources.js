// The four app-monetisation sources. Each returns normalized rows; when a service is not connected/enabled it
// serves seeded demo rows instead. Live calls follow Google's public REST APIs.
//   AdMob        networkReport:generate        -> revenue per app per day          (scope admob.readonly)
//   Ad Manager   REST reports (create/run/fetch) -> revenue per ad unit per day    (scope admanager)   [best effort]
//   Google Ads   googleAds:search (GAQL)       -> cost / installs per campaign/day (scope adwords + developer token)
//   Firebase     GA4 Data API runReport        -> active/new users per property    (scope analytics.readonly)
const google = require('../google');
const demo = require('./demo');

const cache = new Map();
async function cached(key, fn, ttl = 5 * 60000) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const v = await fn(); cache.set(key, { t: Date.now(), v });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return v;
}
const ymd = (iso) => { const [year, month, day] = iso.split('-').map(Number); return { year, month, day }; };
const d8 = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const num = (v) => Number(v == null ? 0 : v);

/* ---------------- AdMob ---------------- */
async function admobLive(s, e) {
  const acct = google.serviceStatus().admob.account.replace(/^accounts\//, '');
  const j = await google.gfetch(`https://admob.googleapis.com/v1/accounts/${acct}/networkReport:generate`, {
    method: 'POST', body: { reportSpec: { dateRange: { startDate: ymd(s), endDate: ymd(e) }, dimensions: ['DATE', 'APP'], metrics: ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS'] } },
  });
  let currency = 'USD'; const rows = [];
  for (const it of Array.isArray(j) ? j : [j]) {
    if (it.header && it.header.localizationSettings) currency = it.header.localizationSettings.currencyCode || currency;
    if (!it.row) continue;
    const d = it.row.dimensionValues || {}, m = it.row.metricValues || {};
    rows.push({ date: d8(d.DATE.value), appId: d.APP.value, appName: d.APP.displayLabel || d.APP.value,
      earnings: num(m.ESTIMATED_EARNINGS && m.ESTIMATED_EARNINGS.microsValue) / 1e6, impressions: num(m.IMPRESSIONS && m.IMPRESSIONS.integerValue),
      clicks: num(m.CLICKS && m.CLICKS.integerValue), requests: num(m.AD_REQUESTS && m.AD_REQUESTS.integerValue) });
  }
  return { rows, currency };
}

/* ---------------- Ad Manager (REST reports; metric names can be overridden in .env) ---------------- */
const amVal = (v) => (v == null ? null : v.stringValue != null ? v.stringValue : v.intValue != null ? Number(v.intValue) : v.doubleValue != null ? Number(v.doubleValue)
  : v.dateValue ? `${v.dateValue.year}-${String(v.dateValue.month).padStart(2, '0')}-${String(v.dateValue.day).padStart(2, '0')}` : v.enumValue || null);
async function adManagerLive(s, e) {
  const net = google.serviceStatus().admanager.account, base = 'https://admanager.googleapis.com/v1';
  const revMetric = process.env.AD_MANAGER_REVENUE_METRIC || 'TOTAL_LINE_ITEM_LEVEL_ALL_REVENUE', impMetric = process.env.AD_MANAGER_IMPRESSION_METRIC || 'AD_SERVER_IMPRESSIONS';
  const rep = await google.gfetch(`${base}/networks/${net}/reports`, { method: 'POST', body: { visibility: 'HIDDEN', reportDefinition: {
    dimensions: ['DATE', 'AD_UNIT_NAME'], metrics: [revMetric, impMetric], dateRange: { fixed: { startDate: ymd(s), endDate: ymd(e) } }, reportType: 'HISTORICAL' } } });
  let op = await google.gfetch(`${base}/${rep.name}:run`, { method: 'POST', body: {} });
  for (let i = 0; i < 40 && !op.done; i++) { await new Promise((r) => setTimeout(r, 1500)); op = await google.gfetch(`${base}/${op.name}`); }
  if (!op.done) throw new Error('Ad Manager report is still running, try again shortly');
  if (op.error) throw new Error(op.error.message || 'Ad Manager report failed');
  const result = (op.response && (op.response.reportResult || op.response.name)) || '';
  const rows = []; let pageToken = '';
  for (let i = 0; i < 50; i++) {
    const j = await google.gfetch(`${base}/${result}:fetchRows?pageSize=1000${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
    for (const r of j.rows || []) {
      const dv = (r.dimensionValues || []).map(amVal), mv = ((r.metricValueGroups || [])[0] || {}).primaryValues || [];
      rows.push({ date: dv[0], adUnit: String(dv[1] || ''), revenue: num(amVal(mv[0])) / 1e6, impressions: num(amVal(mv[1])) });
    }
    if (!j.nextPageToken) break; pageToken = j.nextPageToken;
  }
  return { rows, currency: 'USD' };
}

/* ---------------- Google Ads ---------------- */
async function adsSearch(query) {
  const st = google.serviceStatus().ads, ver = process.env.GOOGLE_ADS_API_VERSION || 'v21', cid = st.account.replace(/-/g, '');
  const headers = { 'developer-token': google.adsDevToken() }; if (st.loginCustomerId) headers['login-customer-id'] = st.loginCustomerId.replace(/-/g, '');
  const out = []; let pageToken = '';
  for (let i = 0; i < 100; i++) {
    const j = await google.gfetch(`https://googleads.googleapis.com/${ver}/customers/${cid}/googleAds:search`, { method: 'POST', headers, body: { query, ...(pageToken ? { pageToken } : {}) } });
    out.push(...(j.results || [])); if (!j.nextPageToken) break; pageToken = j.nextPageToken;
  }
  return out;
}
async function adsLive(s, e) {
  const res = await adsSearch(`SELECT campaign.id, campaign.name, segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${s}' AND '${e}'`);
  let currency = 'USD'; try { const c = await adsSearch('SELECT customer.currency_code FROM customer LIMIT 1'); currency = (c[0] && c[0].customer.currencyCode) || currency; } catch { /* optional */ }
  return { rows: res.map((r) => ({ date: r.segments.date, campaignId: String(r.campaign.id), campaign: r.campaign.name, cost: num(r.metrics.costMicros) / 1e6,
    impressions: num(r.metrics.impressions), clicks: num(r.metrics.clicks), conversions: num(r.metrics.conversions) })), currency };
}

/* ---------------- Firebase (GA4 Data API) ---------------- */
async function firebaseLive(s, e, properties) {
  const rows = [];
  for (const p of properties) {
    const j = await google.gfetch(`https://analyticsdata.googleapis.com/v1beta/properties/${p}:runReport`, { method: 'POST', body: {
      dateRanges: [{ startDate: s, endDate: e }], dimensions: [{ name: 'date' }], metrics: [{ name: 'activeUsers' }, { name: 'newUsers' }, { name: 'sessions' }], limit: 100000 } });
    for (const r of j.rows || []) rows.push({ date: d8(r.dimensionValues[0].value), property: String(p), activeUsers: num(r.metricValues[0].value), newUsers: num(r.metricValues[1].value), sessions: num(r.metricValues[2].value) });
  }
  return { rows, currency: null };
}

/* ---------------- dispatch ---------------- */
const SOURCES = {
  admob: { label: 'AdMob', live: admobLive, demo: demo.admob },
  admanager: { label: 'Ad Manager', live: adManagerLive, demo: demo.adManager },
  ads: { label: 'Google Ads', live: adsLive, demo: demo.ads },
  firebase: { label: 'Firebase', live: firebaseLive, demo: demo.firebase },
};
// -> { rows, currency, live, error? }. A failing live source never breaks the whole sheet.
async function load(name, s, e, extra = []) {
  const src = SOURCES[name], live = google.serviceLive(name);
  if (!live) return { rows: src.demo(s, e), currency: 'USD', live: false };
  try {
    const r = await cached(`${name}|${s}|${e}|${extra.join(',')}|${google.serviceStatus()[name].account}`, () => src.live(s, e, extra));
    return { ...r, live: true };
  } catch (err) { return { rows: [], currency: null, live: true, error: `${src.label}: ${err.message}` }; }
}

// candidates for the mapping table (what exists in each source)
async function options() {
  const today = new Date().toISOString().slice(0, 10), start = new Date(Date.now() - 89 * 864e5).toISOString().slice(0, 10);
  const o = { admobApps: [], adUnits: [], campaigns: [], properties: [], live: {} };
  const dm = demo.options(), st = google.serviceStatus();
  for (const n of Object.keys(SOURCES)) o.live[n] = st[n].live;
  try {
    if (st.admob.live) { const r = await load('admob', start, today); o.admobApps = [...new Map(r.rows.map((x) => [x.appId, { id: x.appId, name: x.appName }])).values()]; } else o.admobApps = dm.admobApps;
    if (st.admanager.live) { const r = await load('admanager', start, today); o.adUnits = [...new Set(r.rows.map((x) => x.adUnit))].sort(); } else o.adUnits = dm.adUnits;
    if (st.ads.live) { const r = await load('ads', start, today); o.campaigns = [...new Map(r.rows.map((x) => [x.campaignId, { id: x.campaignId, name: x.campaign }])).values()]; } else o.campaigns = dm.campaigns;
    if (st.firebase.live) { try { o.properties = await google.listGa4Properties(); } catch { o.properties = []; } } else o.properties = dm.properties;
  } catch { /* partial options are fine */ }
  return o;
}
module.exports = { load, options, SOURCES };
