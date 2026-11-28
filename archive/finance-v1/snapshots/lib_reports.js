// Report pipeline: validates the request, enforces the caller's permissions server-side, fetches, post-processes.
const { SCOPE_DIMENSION, dimById, metById, opById, METRIC_OPERATORS } = require('./catalog');
const provider = require('./adsense');
const store = require('./store');

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const ALL = '*';
const isAdmin = (u) => u.role === 'admin';
// Admin = everything. Sub-admin = whatever the admin granted. Team member = what their sub-admin granted,
// always clamped to the sub-admin's CURRENT access (so shrinking a manager shrinks their whole team).
const DENY = { metrics: [], dimensions: [], sites: [], maxDays: null, canExport: false, canManageUsers: false, maxUsers: 0, finance: false, apps: [] };
const inter = (a, b) => (a === ALL ? b : b === ALL ? a : a.filter((x) => b.includes(x)));
function ownPerms(u) {
  const p = u.permissions || {};
  return {
    metrics: p.metrics === ALL ? ALL : p.metrics || [],
    dimensions: p.dimensions === ALL ? ALL : p.dimensions || [],
    sites: p.sites === ALL ? ALL : p.sites || [],
    maxDays: p.maxDays || null,
    canExport: !!p.canExport,
    canManageUsers: u.role === 'subadmin' && !!p.canManageUsers,
    maxUsers: Number.isInteger(p.maxUsers) && p.maxUsers > 0 ? p.maxUsers : 10,
    finance: !!p.finance, apps: p.apps === ALL ? ALL : p.apps || [],
  };
}
function effective(u) {
  if (isAdmin(u)) return { metrics: ALL, dimensions: ALL, sites: ALL, maxDays: null, canExport: true, canManageUsers: true, maxUsers: Infinity, finance: true, apps: ALL };
  const e = ownPerms(u);
  if (u.role !== 'member') return e;
  const parent = store.users.byId(u.createdBy);
  if (!parent || !parent.active ) return DENY;
  const pe = effective(parent);
  return {
    metrics: inter(e.metrics, pe.metrics), dimensions: inter(e.dimensions, pe.dimensions), sites: inter(e.sites, pe.sites),
    maxDays: pe.maxDays && e.maxDays ? Math.min(pe.maxDays, e.maxDays) : pe.maxDays || e.maxDays,
    canExport: e.canExport && pe.canExport, canManageUsers: false, maxUsers: 0, finance: e.finance && pe.finance, apps: inter(e.apps, pe.apps),
  };
}
// a user is usable only if active and (for team members) their manager is active too
const accountActive = (u) => !!u && u.active && (u.role !== 'member' || (() => { const p = store.users.byId(u.createdBy); return !!p && p.active; })());
const allows = (list, id) => list === ALL || list.includes(id);

const iso = (d) => d.toISOString().slice(0, 10);
const isoRe = /^\d{4}-\d{2}-\d{2}$/;
function resolveRange(r = {}) {
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const shift = (n) => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return d; };
  let s, e = today;
  switch (r.preset) {
    case 'TODAY': s = today; break;
    case 'YESTERDAY': s = e = shift(-1); break;
    case 'LAST_7_DAYS': s = shift(-6); break;
    case 'LAST_30_DAYS': s = shift(-29); break;
    case 'LAST_90_DAYS': s = shift(-89); break;
    case 'MONTH_TO_DATE': s = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)); break;
    case 'LAST_MONTH':
      s = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
      e = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0)); break;
    case 'YEAR_TO_DATE': s = new Date(Date.UTC(today.getUTCFullYear(), 0, 1)); break;
    case 'CUSTOM':
      if (!isoRe.test(r.start) || !isoRe.test(r.end)) throw new HttpError(400, 'Custom range needs start and end (YYYY-MM-DD)');
      s = new Date(r.start + 'T00:00:00Z'); e = new Date(r.end + 'T00:00:00Z'); break;
    default: s = shift(-29);
  }
  if (isNaN(s) || isNaN(e)) throw new HttpError(400, 'Invalid date');
  if (s > e) throw new HttpError(400, 'Start date is after end date');
  return { start: iso(s), end: iso(e), days: Math.round((e - s) / 864e5) + 1 };
}

const arr = (x, name, max) => {
  if (x == null) return [];
  if (!Array.isArray(x) || x.length > max) throw new HttpError(400, `${name} must be an array (max ${max})`);
  return x;
};

async function runReport(user, body = {}) {
  const perm = effective(user);
  const metrics = [...new Set(arr(body.metrics, 'metrics', 30))];
  const dimensions = [...new Set(arr(body.dimensions, 'dimensions', 6))];
  const dimFilters = arr(body.filters, 'filters', 30);
  const metFilters = arr(body.metricFilters, 'metricFilters', 10);
  const limit = Math.min(Math.max(parseInt(body.limit, 10) || 1000, 1), 10000);

  if (!metrics.length) throw new HttpError(400, 'Select at least one metric');
  const cat = provider.catalog();
  const okDim = new Set(cat.dimensions.map((x) => x.id)), okMet = new Set(cat.metrics.map((x) => x.id));
  for (const m of metrics) {
    if (!okMet.has(m)) throw new HttpError(400, `Unknown metric ${m}`);
    if (!allows(perm.metrics, m)) throw new HttpError(403, `You don't have access to metric ${m}`);
  }
  for (const d of dimensions) {
    if (!okDim.has(d)) throw new HttpError(400, `Unknown dimension ${d}`);
    if (!allows(perm.dimensions, d)) throw new HttpError(403, `You don't have access to dimension ${d}`);
  }

  // dimension filters
  let filters = dimFilters.map((f) => {
    if (!f || !okDim.has(f.dimension) || !opById[f.operator] || typeof f.value !== 'string' || !f.value.length || f.value.length > 300)
      throw new HttpError(400, 'Invalid filter');
    if (!allows(perm.dimensions, f.dimension)) throw new HttpError(403, `You can't filter by ${f.dimension}`);
    return { dimension: f.dimension, operator: f.operator, value: f.value };
  });

  // site scoping (sub-admins only). Filters on one dimension are OR'ed by AdSense, so we rebuild
  // the scope-dimension filters ourselves: user EQUALS values are intersected with the allowed list.
  if (perm.sites !== ALL) {
    const scopeF = filters.filter((f) => f.dimension === SCOPE_DIMENSION);
    if (scopeF.some((f) => f.operator !== 'EQUALS')) throw new HttpError(400, 'Site filters must use "equals"');
    let sites = perm.sites;
    if (scopeF.length) sites = scopeF.map((f) => f.value).filter((v) => perm.sites.includes(v));
    filters = filters.filter((f) => f.dimension !== SCOPE_DIMENSION);
    if (!sites.length) return emptyResult(metrics, dimensions, body, 0);
    sites.forEach((s) => filters.push({ dimension: SCOPE_DIMENSION, operator: 'EQUALS', value: s }));
  }

  const range = resolveRange(body.dateRange);
  if (perm.maxDays && range.days > perm.maxDays) throw new HttpError(403, `Your access is limited to ${perm.maxDays} days per report`);

  const mf = metFilters.map((f) => {
    if (!f || !metById[f.metric] || !METRIC_OPERATORS.includes(f.operator) || !isFinite(Number(f.value))) throw new HttpError(400, 'Invalid metric filter');
    if (!allows(perm.metrics, f.metric)) throw new HttpError(403, `You can't filter by metric ${f.metric}`);
    return { metric: f.metric, operator: f.operator, value: Number(f.value) };
  });
  // metric filters need their metric present in the fetch
  const fetchMetrics = [...new Set([...metrics, ...mf.map((f) => f.metric)])];

  const res = await provider.fetchReport({ ...range, metrics: fetchMetrics, dimensions, filters, limit: mf.length ? 10000 : limit });
  let rows = res.rows;
  const cmp = { GT: (a, b) => a > b, GTE: (a, b) => a >= b, LT: (a, b) => a < b, LTE: (a, b) => a <= b, EQ: (a, b) => a === b };
  if (mf.length) rows = rows.filter((r) => mf.every((f) => cmp[f.operator](r[f.metric], f.value)));

  // sorting
  const sortBy = body.sortBy && (dimensions.includes(body.sortBy) || metrics.includes(body.sortBy)) ? body.sortBy
    : dimensions.includes('DATE') ? 'DATE' : dimensions.length === 1 && ['WEEK', 'MONTH'].includes(dimensions[0]) ? dimensions[0] : metrics[0];
  const dir = body.sortDir === 'asc' || (!body.sortDir && dimensions.includes(sortBy)) ? 1 : -1;
  rows.sort((a, b) => (a[sortBy] > b[sortBy] ? 1 : a[sortBy] < b[sortBy] ? -1 : 0) * dir);
  rows = rows.slice(0, limit);
  // never leak metrics that were only fetched for filtering
  const strip = (o) => { const out = {}; [...dimensions, ...metrics].forEach((k) => { out[k] = o[k]; }); return out; };

  return {
    mode: provider.MODE, currency: res.currency, range,
    columns: [...dimensions.map((id) => ({ id, label: dimById[id].label, type: 'dimension' })),
      ...metrics.map((id) => ({ id, label: metById[id].label, type: 'metric', format: metById[id].format }))],
    rows: rows.map(strip),
    totals: res.totals && !mf.length ? strip(res.totals) : null,
    sortBy, sortDir: dir === 1 ? 'asc' : 'desc',
  };
}
function emptyResult(metrics, dimensions, body, n) {
  return {
    mode: provider.MODE, currency: 'USD', range: resolveRange(body.dateRange),
    columns: [...dimensions.map((id) => ({ id, label: dimById[id].label, type: 'dimension' })),
      ...metrics.map((id) => ({ id, label: metById[id].label, type: 'metric', format: metById[id].format }))],
    rows: [], totals: null, sortBy: metrics[0], sortDir: 'desc', n,
  };
}

module.exports = { resolveRange, runReport, effective, accountActive, isAdmin, HttpError, ALL };
