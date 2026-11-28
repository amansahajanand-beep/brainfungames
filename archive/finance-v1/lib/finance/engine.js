// Combined finance sheet per app:  Revenue (AdMob + Ad Manager)  -  Expense (Google Ads spend)  -  GST  =  Net profit,  ROAS = revenue / spend.
// GST is entered by the admin (rate + whether it applies to expense, revenue or both) with an optional per-app rate override.
const store = require('../store');
const sources = require('./sources');
const { resolveRange, effective, isAdmin, HttpError, ALL } = require('../reports');

const DEFAULT_SETTINGS = { gstRate: 18, gstOnExpense: true, gstOnRevenue: false, configured: false };
function getSettings() { return { ...DEFAULT_SETTINGS, ...(store.settings.get().finance || {}) }; }
function saveSettings(b = {}) {
  const rate = Number(b.gstRate);
  if (!isFinite(rate) || rate < 0 || rate > 100) throw new HttpError(400, 'GST rate must be a number between 0 and 100');
  const s = { gstRate: Math.round(rate * 100) / 100, gstOnExpense: !!b.gstOnExpense, gstOnRevenue: !!b.gstOnRevenue, configured: true };
  store.settings.set('finance', s); return s;
}

const DIMS = { app: { id: 'APP', label: 'App' }, platform: { id: 'PLATFORM', label: 'Platform' }, date: { id: 'DATE', label: 'Date' } };
const METRICS = [
  ['ADMOB_REVENUE', 'AdMob revenue', 'currency'], ['ADMANAGER_REVENUE', 'Ad Manager revenue', 'currency'], ['REVENUE', 'Total revenue', 'currency'],
  ['AD_SPEND', 'Expense (ad spend)', 'currency'], ['GST', 'GST', 'currency'], ['TOTAL_COST', 'Total cost', 'currency'], ['NET_PROFIT', 'Net profit', 'currency'],
  ['MARGIN', 'Margin', 'percent'], ['ROAS', 'ROAS', 'ratio'], ['ROAS_NET', 'ROAS after GST', 'ratio'],
  ['INSTALLS', 'Installs (Firebase)', 'int'], ['PAID_INSTALLS', 'Paid installs', 'int'], ['CPI', 'CPI', 'currency'], ['DAU', 'Avg daily users', 'int'], ['ARPDAU', 'ARPDAU', 'currency'],
].map(([id, label, format]) => ({ id, label, format, type: 'metric' }));
const div = (a, b) => (b ? a / b : null);

function derive(a) {
  const revenue = a.admob + a.adm, cost = a.spend + a.gstExp, gst = a.gstExp + a.gstRev, net = revenue - a.spend - gst, days = a.dates.size || 1;
  return {
    ADMOB_REVENUE: a.admob, ADMANAGER_REVENUE: a.adm, REVENUE: revenue, AD_SPEND: a.spend, GST: gst, TOTAL_COST: a.spend + gst, NET_PROFIT: net,
    MARGIN: div(net, revenue), ROAS: div(revenue, a.spend), ROAS_NET: div(revenue - a.gstRev, cost), INSTALLS: a.installs, PAID_INSTALLS: a.paidInst,
    CPI: div(a.spend, a.paidInst), DAU: a.dauSum / days, ARPDAU: div(revenue, a.dauSum),
  };
}
const blank = () => ({ admob: 0, adm: 0, spend: 0, gstExp: 0, gstRev: 0, paidInst: 0, installs: 0, dauSum: 0, dates: new Set() });

async function buildSheet(user, body = {}) {
  const perm = effective(user);
  if (!isAdmin(user) && !perm.finance) throw new HttpError(403, "You don't have access to the finance sheet");
  const range = resolveRange(body.dateRange);
  if (perm.maxDays && range.days > perm.maxDays) throw new HttpError(403, `Your access is limited to ${perm.maxDays} days per report`);
  const groupBy = [...new Set((Array.isArray(body.groupBy) ? body.groupBy : ['app']).filter((g) => DIMS[g]))]; if (!groupBy.length) groupBy.push('app');
  const wanted = Array.isArray(body.metrics) && body.metrics.length ? METRICS.filter((m) => body.metrics.includes(m.id)) : METRICS;
  const cfg = getSettings(), allApps = store.apps.all();
  const inScope = (a) => perm.apps === ALL || perm.apps.includes(a.id);
  const scopeIds = Array.isArray(body.appIds) && body.appIds.length ? new Set(body.appIds) : null;
  const apps = allApps.filter((a) => inScope(a) && (!scopeIds || scopeIds.has(a.id)));
  const props = [...new Set(allApps.map((a) => a.firebaseProperty).filter(Boolean))];

  const [admob, amRes, adsRes, fbRes] = await Promise.all([
    sources.load('admob', range.start, range.end), sources.load('admanager', range.start, range.end),
    sources.load('ads', range.start, range.end), sources.load('firebase', range.start, range.end, props),
  ]);

  // ---- map native rows to apps
  const lc = (s) => String(s || '').toLowerCase();
  const byAdmob = new Map(allApps.filter((a) => a.admobAppId).map((a) => [a.admobAppId, a]));
  const byProp = new Map(allApps.filter((a) => a.firebaseProperty).map((a) => [String(a.firebaseProperty), a]));
  const unitApp = (name) => allApps.find((a) => (a.adManagerUnits || []).some((p) => p && lc(name).includes(lc(p))));
  const campApp = (id, name) => allApps.find((a) => (a.adsCampaigns || []).some((p) => p && (String(p) === String(id) || lc(name).includes(lc(p)))));
  const rec = new Map(), unmapped = { admob: 0, adManager: 0, spend: 0, items: new Set() };
  const get = (a, date) => { const k = a.id + '|' + date; let r = rec.get(k); if (!r) { r = { app: a, date, ...blank() }; rec.set(k, r); } return r; };
  for (const r of admob.rows) { const a = byAdmob.get(r.appId); if (!a) { unmapped.admob += r.earnings; unmapped.items.add('AdMob: ' + r.appName); continue; } if (inScope(a)) get(a, r.date).admob += r.earnings; }
  for (const r of amRes.rows) { const a = unitApp(r.adUnit); if (!a) { unmapped.adManager += r.revenue; unmapped.items.add('Ad Manager: ' + r.adUnit); continue; } if (inScope(a)) get(a, r.date).adm += r.revenue; }
  for (const r of adsRes.rows) { const a = campApp(r.campaignId, r.campaign); if (!a) { unmapped.spend += r.cost; unmapped.items.add('Google Ads: ' + r.campaign); continue; } if (inScope(a)) { const x = get(a, r.date); x.spend += r.cost; x.paidInst += r.conversions; } }
  for (const r of fbRes.rows) { const a = byProp.get(String(r.property)); if (a && inScope(a)) { const x = get(a, r.date); x.installs += r.newUsers; x.dauSum += r.activeUsers; } }

  // ---- GST per app-day, then group
  const groups = new Map();
  for (const r of rec.values()) {
    if (scopeIds && !scopeIds.has(r.app.id)) continue;
    const rate = (r.app.gstRate != null && r.app.gstRate !== '' ? Number(r.app.gstRate) : cfg.gstRate) / 100, revenue = r.admob + r.adm;
    r.gstExp = cfg.gstOnExpense ? r.spend * rate : 0; r.gstRev = cfg.gstOnRevenue ? revenue * rate : 0;
    const vals = groupBy.map((g) => (g === 'app' ? r.app.name : g === 'platform' ? r.app.platform || '' : r.date));
    const key = vals.join('\u0001'); let g = groups.get(key); if (!g) { g = { vals, ...blank() }; groups.set(key, g); }
    for (const f of ['admob', 'adm', 'spend', 'gstExp', 'gstRev', 'paidInst', 'installs', 'dauSum']) g[f] += r[f];
    g.dates.add(r.date);
  }
  const total = blank(); const tdates = new Set();
  for (const g of groups.values()) { for (const f of ['admob', 'adm', 'spend', 'gstExp', 'gstRev', 'paidInst', 'installs', 'dauSum']) total[f] += g[f]; g.dates.forEach((d) => tdates.add(d)); }
  total.dates = tdates;
  // DAU averages should be per-day across the whole range, not per group-day count
  const rows = [...groups.values()].map((g) => { const o = {}; groupBy.forEach((d, i) => { o[DIMS[d].id] = g.vals[i]; }); const m = derive(g); wanted.forEach((c) => { o[c.id] = m[c.id]; }); return o; });
  const hasDate = groupBy.includes('date');
  rows.sort((a, b) => (hasDate ? (a.DATE > b.DATE ? 1 : a.DATE < b.DATE ? -1 : (b.NET_PROFIT || 0) - (a.NET_PROFIT || 0)) : (b.NET_PROFIT || 0) - (a.NET_PROFIT || 0)));
  const tm = derive(total), totals = {}; wanted.forEach((c) => { totals[c.id] = tm[c.id]; });

  // ---- honesty about what is live vs demo
  const srcStatus = [['admob', 'AdMob', admob], ['admanager', 'Ad Manager', amRes], ['ads', 'Google Ads', adsRes], ['firebase', 'Firebase', fbRes]].map(([id, label, r]) => ({ id, label, live: r.live, error: r.error || null }));
  const warnings = [];
  if (srcStatus.some((s) => s.live) && srcStatus.some((s) => !s.live)) warnings.push('Some sources are showing demo data while others are live, so the totals mix real and sample numbers.');
  srcStatus.filter((s) => s.error).forEach((s) => warnings.push(s.error));
  const cur = [admob.currency, adsRes.currency].filter(Boolean);
  if (cur.length === 2 && cur[0] !== cur[1] && admob.live && adsRes.live) warnings.push(`AdMob is in ${cur[0]} but Google Ads is in ${cur[1]}. Amounts are not converted, so profit may be wrong.`);
  if (!allApps.length) warnings.push('No apps are set up yet. Add apps in the Apps page to link their revenue, expense and installs.');
  const out = {
    range, currency: adsRes.currency || admob.currency || 'USD', groupBy, apps: apps.length, settings: { gstRate: cfg.gstRate, gstOnExpense: cfg.gstOnExpense, gstOnRevenue: cfg.gstOnRevenue, configured: cfg.configured },
    columns: [...groupBy.map((g) => ({ id: DIMS[g].id, label: DIMS[g].label, type: 'dimension' })), ...wanted], rows, totals, sources: srcStatus, warnings,
  };
  if (isAdmin(user) && (unmapped.admob || unmapped.adManager || unmapped.spend)) out.unmapped = { admob: unmapped.admob, adManager: unmapped.adManager, spend: unmapped.spend, items: [...unmapped.items].slice(0, 12) };
  return out;
}
module.exports = { buildSheet, getSettings, saveSettings, METRICS };
