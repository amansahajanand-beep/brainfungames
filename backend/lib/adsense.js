// AdSense data provider: real Management API v2 when credentials exist, otherwise seeded demo data.
const { SCOPE_DIMENSION, DIMENSIONS, METRICS, opById, metById } = require('./catalog');

const google = require('./google');
const dates = require('./dates');
const isReal = () => google.isLive();

/* ------------------------------ LIVE ------------------------------ */
const parts = (iso, p) => { const [y, m, d] = iso.split('-').map(Number); return [[p + '.year', y], [p + '.month', m], [p + '.day', d]]; };

async function fetchLive({ start, end, metrics, dimensions, filters, limit }) {
  const q = new URLSearchParams();
  q.set('dateRange', 'CUSTOM');
  parts(start, 'startDate').concat(parts(end, 'endDate')).forEach(([k, v]) => q.set(k, v));
  metrics.forEach((x) => q.append('metrics', x));
  dimensions.forEach((x) => q.append('dimensions', x));
  filters.forEach((f) => q.append('filters', `${f.dimension}${opById[f.operator].api}${String(f.value).replace(/([,\\])/g, '\\$1')}`));
  q.set('limit', String(limit));
  q.set('reportingTimeZone', process.env.REPORTING_TIME_ZONE || 'ACCOUNT_TIME_ZONE');
  const acct = google.creds().account;
  const url = `https://adsense.googleapis.com/v2/${acct.startsWith('accounts/') ? '' : 'accounts/'}${acct}/reports:generate?${q}`;
  const r = await fetch(url, { headers: { authorization: 'Bearer ' + (await google.accessToken()) } });
  const j = await r.json();
  if (!r.ok) throw new Error('AdSense API: ' + (j.error && j.error.message || r.statusText));
  const heads = j.headers || [];
  const conv = (cells) => {
    const o = {};
    heads.forEach((h, i) => {
      const v = cells[i] && cells[i].value;
      o[h.name] = h.type === 'DIMENSION' ? (v ?? '') : Number(v ?? 0);
    });
    return o;
  };
  return {
    rows: (j.rows || []).map((r2) => conv(r2.cells)),
    totals: j.totals ? conv(j.totals.cells) : null,
    currency: (heads.find((h) => h.currencyCode) || {}).currencyCode || 'USD',
  };
}

/* ------------------------------ DEMO ------------------------------ */
const SITES = ['newsdaily.example', 'techbuzz.example', 'recipes.example', 'travelnook.example', 'gamezone.example', 'financetips.example'];
const COUNTRIES = [['United States', 1], ['India', 0.7], ['United Kingdom', 0.5], ['Canada', 0.4], ['Germany', 0.4], ['Australia', 0.3], ['Brazil', 0.3], ['France', 0.3], ['Japan', 0.25], ['Indonesia', 0.2]];
const CPM = { 'United States': 9, India: 1.1, 'United Kingdom': 6.5, Canada: 6, Germany: 5.5, Australia: 6.5, Brazil: 1.6, France: 4.5, Japan: 5, Indonesia: 0.9 };
const PLATFORMS = [['Mobile', 0.62, 0.85], ['Desktop', 0.32, 1.25], ['Tablet', 0.06, 0.95]];
const UNITS = [
  { name: 'Header banner', product: 'AdSense for content', format: 'Display ads', channel: 'Above the fold' },
  { name: 'Sidebar rectangle', product: 'AdSense for content', format: 'Display ads', channel: 'Sidebar' },
  { name: 'In-article', product: 'AdSense for content', format: 'In-article ads', channel: 'In content' },
  { name: 'In-feed', product: 'AdSense for content', format: 'In-feed ads', channel: 'In content' },
  { name: 'Anchor', product: 'Auto ads', format: 'Anchor ads', channel: 'Sticky' },
  { name: 'Matched content', product: 'AdSense for content', format: 'Matched content', channel: 'Footer' },
];
const DEMO_DAYS = 400;

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const iso = (dt) => dt.toISOString().slice(0, 10);
function weekStart(dt) { const x = new Date(dt); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return iso(x); }

let demoRows = null;
function buildDemo() {
  const rand = rng(42);
  const rows = [];
  const today = new Date(dates.todayInTZ() + 'T00:00:00Z'); // same business day as reports and the sync scheduler
  SITES.forEach((site, si) => {
    const units = [0, 1, 2, 3, 4, 5].filter((i) => (i + si) % 2 === 0 || i === 4).slice(0, 3);
    const siteScale = 0.6 + si * 0.25;
    for (let k = DEMO_DAYS - 1; k >= 0; k--) {
      const dt = new Date(today); dt.setUTCDate(dt.getUTCDate() - k);
      const date = iso(dt), week = weekStart(dt), month = date.slice(0, 7);
      const dow = dt.getUTCDay();
      const season = (dow === 0 || dow === 6 ? 0.85 : 1.05) * (1 + 0.15 * Math.sin((DEMO_DAYS - k) / 40 + si)) * (1 + (DEMO_DAYS - k) / 1600);
      for (const [country, cw] of COUNTRIES) for (const [plat, pw, pm] of PLATFORMS) for (const ui of units) {
        const u = UNITS[ui];
        const pv = Math.round(900 * siteScale * cw * pw * season * (0.7 + rand() * 0.6));
        if (pv < 2) continue;
        const requests = Math.round(pv * (1.6 + rand() * 0.8));
        const impressions = Math.round(requests * (0.78 + rand() * 0.18));
        const clicks = Math.round(impressions * (0.006 + rand() * 0.02) * (u.format === 'Anchor ads' ? 1.3 : 1));
        const earnings = (impressions / 1000) * CPM[country] * pm * (0.8 + rand() * 0.4) * (u.format === 'In-article ads' ? 1.2 : 1);
        rows.push({
          DATE: date, WEEK: week, MONTH: month, [SCOPE_DIMENSION]: site, COUNTRY_NAME: country, PLATFORM_TYPE_NAME: plat,
          AD_UNIT_NAME: u.name, PRODUCT_NAME: u.product, AD_FORMAT_NAME: u.format, CUSTOM_CHANNEL_NAME: u.channel,
          _pv: pv, _req: requests, _imp: impressions, _clk: clicks, _earn: earnings,
        });
      }
    }
  });
  return rows;
}

function derive(a, metrics) {
  const o = {};
  const rpm = (e, n) => (n ? (e / n) * 1000 : 0);
  const map = {
    ESTIMATED_EARNINGS: a.e, PAGE_VIEWS: a.pv, IMPRESSIONS: a.i, CLICKS: a.c, AD_REQUESTS: a.r,
    PAGE_VIEWS_RPM: rpm(a.e, a.pv), IMPRESSIONS_RPM: rpm(a.e, a.i),
    IMPRESSIONS_CTR: a.i ? a.c / a.i : 0, COST_PER_CLICK: a.c ? a.e / a.c : 0,
    AD_REQUESTS_COVERAGE: a.r ? a.i / a.r : 0,
  };
  metrics.forEach((m) => { o[m] = Math.round((map[m] ?? 0) * 1e6) / 1e6; });
  return o;
}
const blank = () => ({ e: 0, pv: 0, i: 0, c: 0, r: 0 });
const add = (a, r) => { a.e += r._earn; a.pv += r._pv; a.i += r._imp; a.c += r._clk; a.r += r._req; };

function matches(row, f) {
  const v = String(row[f.dimension] ?? ''); const x = String(f.value);
  switch (f.operator) {
    case 'EQUALS': return v === x;
    case 'NOT_EQUALS': return v !== x;
    case 'CONTAINS': return v.toLowerCase().includes(x.toLowerCase());
    case 'NOT_CONTAINS': return !v.toLowerCase().includes(x.toLowerCase());
    case 'REGEX': try { return new RegExp(x, 'i').test(v); } catch { return false; }
    case 'NOT_REGEX': try { return !new RegExp(x, 'i').test(v); } catch { return true; }
  }
  return true;
}

async function fetchDemo({ start, end, metrics, dimensions, filters, limit }) {
  demoRows ||= buildDemo();
  // same dimension => OR, different dimensions => AND (AdSense semantics)
  const byDim = {};
  filters.forEach((f) => (byDim[f.dimension] ||= []).push(f));
  const groups = Object.values(byDim);
  const groupsMap = new Map(); const total = blank();
  for (const r of demoRows) {
    if (r.DATE < start || r.DATE > end) continue;
    let ok = true;
    for (const g of groups) {
      // positive operators OR together; negative operators must all hold
      const neg = g.filter((f) => /^NOT_/.test(f.operator)), pos = g.filter((f) => !/^NOT_/.test(f.operator));
      if (neg.some((f) => !matches(r, f)) || (pos.length && !pos.some((f) => matches(r, f)))) { ok = false; break; }
    }
    if (!ok) continue;
    add(total, r);
    const key = dimensions.map((d) => r[d]).join('\u0001');
    let g = groupsMap.get(key);
    if (!g) { g = { dims: dimensions.map((d) => r[d]), a: blank() }; groupsMap.set(key, g); }
    add(g.a, r);
  }
  const rows = [...groupsMap.values()].slice(0, limit).map((g) => {
    const o = {}; dimensions.forEach((d, i) => { o[d] = g.dims[i]; });
    return Object.assign(o, derive(g.a, metrics));
  });
  return { rows, totals: derive(total, metrics), currency: 'USD' };
}

// Straight from the source (live AdSense API, or the seeded demo data). The sync jobs use this to fill the database.
const fetchSource = (args) => (isReal() ? fetchLive(args) : fetchDemo(args));
// Which stored account the dashboard reads: the built-in demo account, or the connected AdSense account. Each keeps its own data.
const publisherId = () => (isReal() ? String(google.creds().account).replace(/^accounts\//, '') : 'demo');
// Reports are answered from the database when it holds the data (see sync/warehouse.js), otherwise from the source.
async function fetchReport(args) {
  try {
    const stored = await require('./warehouse').tryServe(args, publisherId());
    if (stored) return stored;
  } catch (e) {
    if (e.status) throw e; // e.g. invalid regex in a filter
    console.warn('Stored data unavailable, using the source instead:', e.message);
  }
  return fetchSource(args);
}
const supports = (x) => isReal() || x.demo;
const catalog = () => ({ mode: isReal() ? 'live' : 'demo', dimensions: DIMENSIONS.filter(supports), metrics: METRICS.filter(supports) });
const listSites = async () => { if (!isReal()) return SITES.slice().sort(); try { return await google.listSites(); } catch { return []; } };
module.exports = { fetchReport, fetchSource, fetchLive, publisherId, isReal, catalog, listSites, metById };
Object.defineProperty(module.exports, 'MODE', { enumerable: true, get: () => (isReal() ? 'live' : 'demo') });
