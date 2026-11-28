'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };
let token = ''; try { token = sessionStorage.getItem('tok') || ''; } catch { /* ignore */ }
let me = null, chart = null, last = null, prev = null, sort = null, chartMetric = null, tableSearch = '', page = 0, fbMode = 'dim', runTimer = null;

const IC = {
  plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4"/>',
  file: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M9 13h6M9 17h6"/>', link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M16 4.5a3.5 3.5 0 010 7M18 14c2.2.6 3.5 2.6 3.5 6"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>', menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>', plus: '<path d="M12 5v14M5 12h14"/>', download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>', layers: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>', refresh: '<path d="M20 11a8 8 0 00-14-4M4 4v4h4M4 13a8 8 0 0014 4M20 20v-4h-4"/>', dollar: '<path d="M12 2v20M17 6.5C16 5 14.3 4.5 12 4.5c-2.8 0-4.5 1.3-4.5 3.2 0 4.8 9 2.2 9 7 0 2-1.8 3.3-4.5 3.3-2.5 0-4.3-.7-5.5-2.5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', cursor: '<path d="M5 3l14 7-6 2-2 6z"/>', percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>', bars: '<path d="M5 20V10M12 20V4M19 20v-7"/>', cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>',
};
const ic = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24">${IC[n] || IC.bars}</svg>`;
const metricIcon = (id) => (/EARN/.test(id) ? 'dollar' : /RPM|COST/.test(id) ? 'trend' : /CTR|COVERAGE|VIEWAB|MEASUR|RATIO/.test(id) ? 'percent' : /CLICK/.test(id) ? 'cursor' : /IMPRESS/.test(id) ? 'eye' : /PAGE|REQUEST/.test(id) ? 'layers' : 'bars');
const KC = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6'];

const OPS = [['EQUALS', 'equals'], ['NOT_EQUALS', 'does not equal'], ['CONTAINS', 'contains'], ['NOT_CONTAINS', 'does not contain'], ['REGEX', 'matches regex'], ['NOT_REGEX', 'does not match regex']];
const MOPS = [['GT', '>'], ['GTE', '≥'], ['LT', '<'], ['LTE', '≤'], ['EQ', '=']];
const opLabel = (k) => (OPS.concat(MOPS).find((o) => o[0] === k) || [k, k])[1];
const PRESETS = [['TODAY', 'Today'], ['YESTERDAY', 'Yesterday'], ['LAST_7_DAYS', '7D'], ['LAST_30_DAYS', '30D'], ['LAST_90_DAYS', '90D'], ['MONTH_TO_DATE', 'MTD'], ['YEAR_TO_DATE', 'YTD'], ['CUSTOM', 'Custom']];
const HELP = {
  ESTIMATED_EARNINGS: 'Your estimated earnings for the period. Final amounts can change after AdSense reviews invalid traffic.',
  PAGE_VIEWS: 'How many times your pages were viewed.', PAGE_VIEWS_RPM: 'Earnings per 1,000 page views.',
  IMPRESSIONS: 'How many ads were shown.', IMPRESSIONS_RPM: 'Earnings per 1,000 ad impressions.',
  CLICKS: 'How many times visitors clicked your ads.', IMPRESSIONS_CTR: 'Click-through rate: clicks divided by impressions.',
  COST_PER_CLICK: 'Average earnings for each click (CPC).', AD_REQUESTS: 'How many times your pages asked AdSense for an ad.',
  AD_REQUESTS_COVERAGE: 'Share of ad requests that were filled with an ad.',
};
const helpTip = (id) => (HELP[id] ? ` <span class="help" title="${esc(HELP[id])}" tabindex="0" aria-label="${esc(HELP[id])}">?</span>` : '');
// One-click report types: each simply picks the "break down by" dimension
const REPORTS = [
  ['trend', 'Daily trend', ['DATE']], ['week', 'Weekly', ['WEEK']], ['month', 'Monthly', ['MONTH']], ['site', 'By site', ['@SCOPE']],
  ['country', 'By country', ['COUNTRY_NAME']], ['device', 'By device', ['PLATFORM_TYPE_NAME']], ['unit', 'By ad unit', ['AD_UNIT_NAME']],
  ['format', 'By ad format', ['AD_FORMAT_NAME']], ['product', 'By product', ['PRODUCT_NAME']], ['summary', 'Summary', []],
];
const reportDims = (r) => r[2].map((d) => (d === '@SCOPE' ? me.scopeDimension : d));
const availableReports = () => REPORTS.filter((r) => reportDims(r).every((d) => me.dimensions.some((x) => x.id === d)) && (r[2].length || true));
const sameDims = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const prettyRange = (s, e) => { const f = (x, y) => new Date(x + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' }); return s === e ? f(s, 1) : `${f(s)} – ${f(e, 1)}`; };
function confirmBox(title, msg, yesLabel, onYes) {
  confirmBox.cb = onYes;
  modal(`<h2>${esc(title)}</h2><p class="muted" style="margin-bottom:18px">${esc(msg)}</p><div class="head-actions" style="justify-content:flex-end"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="confirmYes">${esc(yesLabel)}</button></div>`);
}

const q = { preset: 'LAST_30_DAYS', start: '', end: '', metrics: [], dimensions: [], filters: [], mfilters: [], limit: 1000, compare: true };

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { method: opts.method || 'GET', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { logout(); throw new Error('Session expired'); }
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2600); }
function logout() { token = ''; try { sessionStorage.removeItem('tok'); } catch { /* ignore */ } me = null; $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }

function fmt(v, col, cur, compact) {
  if (v == null || v === '' || !isFinite(v)) return '–';
  switch (col.format) {
    case 'currency': return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD', maximumFractionDigits: compact && v >= 1000 ? 0 : 2 }).format(v);
    case 'percent': return (v * 100).toFixed(2) + '%';
    case 'ratio': return Number(v).toFixed(2) + '×';
    case 'int': return Math.round(v).toLocaleString();
    default: return Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
}

/* ---------- theme / shell ---------- */
function paintTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('#themeBtn').innerHTML = `${ic(dark ? 'sun' : 'moon')}<span>${dark ? 'Light mode' : 'Dark mode'}</span>`;
  if (typeof ovRedraw === 'function') ovRedraw();
  if (typeof rDrawChart === 'function') rDrawChart();
}
$('#themeBtn').onclick = () => { const d = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = d; store.set('theme', d); paintTheme(); };
$('#menuBtn').innerHTML = ic('menu');
$('#menuBtn').onclick = () => document.body.classList.add('nav-open');
$('#backdrop').onclick = () => document.body.classList.remove('nav-open');
$('#logoutBtn').onclick = logout;

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#loginErr').textContent = '';
  const f = new FormData(e.target);
  try {
    const j = await api('/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
    token = j.token; try { sessionStorage.setItem('tok', token); } catch { /* ignore */ } e.target.reset(); await boot();
  } catch (err) { $('#loginErr').textContent = err.message; }
});

function modal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
$('#pwBtn').onclick = () => modal(`<h2>Change password</h2>
  <label class="fld">Current password<input id="pw1" type="password"></label><label class="fld">New password (min 8)<input id="pw2" type="password"></label>
  <div class="err" id="mErr"></div><div class="head-actions" style="justify-content:flex-end"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="pwSave">Save</button></div>`);

/* ---------- boot ---------- */
async function boot() {
  if (!token) return logout();
  try { me = await api('/me'); } catch { return logout(); }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#uName').textContent = me.user.name; $('#uRole').textContent = me.user.role === 'admin' ? 'Administrator' : me.user.role === 'member' ? 'Team member' : 'Sub-admin';
  $('#avatar').textContent = (me.user.name || '?').trim().charAt(0).toUpperCase();
  const b = $('#modeBadge'); b.textContent = me.mode === 'live' ? 'Live data' : 'Demo data'; b.className = 'sb-sub ' + (me.mode === 'live' ? '' : 'demo');
  const tabs = [['dashboard', 'Overview', 'grid'], ['reports', 'Reports', 'file']];
  if (me.canFinance) tabs.push(['finance', 'Finance', 'dollar']);
  if (me.user.role === 'admin') tabs.push(['apps', 'Apps', 'layers'], ['users', 'Sub-admins', 'users'], ['connections', 'Connections', 'plug'], ['activity', 'Activity', 'activity']); else if (me.canManageUsers) tabs.push(['users', 'My team', 'users']);
  $('#tabs').innerHTML = tabs.map(([id, l, i]) => `<button class="nav-btn" data-t="${id}">${ic(i)}<span>${l}</span></button>`).join('');
  const have = (id) => me.metrics.some((m) => m.id === id);
  q.metrics = ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'PAGE_VIEWS_RPM'].filter(have);
  if (!q.metrics.length) q.metrics = me.metrics.slice(0, 4).map((m) => m.id);
  q.dimensions = me.dimensions.some((d) => d.id === 'DATE') ? ['DATE'] : [];
  q.filters = []; q.mfilters = []; q.preset = 'LAST_30_DAYS'; chartMetric = null; last = prev = null;
  paintTheme(); resetReports(); resetOverview(); resetFinance(); showTab(/^#r=/.test(location.hash) ? 'reports' : /^#oauth=/.test(location.hash) && me.user.role === 'admin' ? 'connections' : 'dashboard');
}
function showTab(t) {
  document.body.classList.remove('nav-open');
  ['dashboard', 'reports', 'finance', 'apps', 'users', 'connections', 'activity'].forEach((x) => $('#view-' + x).classList.toggle('hidden', x !== t));
  $$('#tabs .nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.t === t));
  if (t === 'dashboard') renderOverview();
  if (t === 'reports') renderReports();
  if (t === 'finance') renderFinance();
  if (t === 'apps') loadApps();
  if (t === 'connections') loadConnections();
  if (t === 'users') loadUsers(); if (t === 'activity') loadActivity();
}

/* ---------- dashboard shell ---------- */
const groupBy = (list) => { const g = {}; list.forEach((x) => (g[x.group || 'Metrics'] ||= []).push(x)); return g; };
const dimLabel = (id) => (me.dimensions.find((d) => d.id === id) || { label: id }).label;
const metLabel = (id) => (me.metrics.find((m) => m.id === id) || { label: id }).label;

function renderDashboard() {
  const v = $('#view-dashboard');
  if (!me.metrics.length) { v.innerHTML = '<div class="card empty">No metrics have been enabled for your account yet. Ask an admin to grant access.</div>'; return; }
  v.innerHTML = `
  <div class="page-head">
    <div><h1 class="page-title">AdSense overview</h1><div class="page-sub" id="sub"></div></div>
    <div class="head-actions">
      <div class="seg" id="presets">${PRESETS.map(([k, l]) => `<button data-preset="${k}">${l}</button>`).join('')}</div>
      <div class="date-custom hidden" id="customDates"><input type="date" id="dStart"><span class="muted">to</span><input type="date" id="dEnd"><button class="btn small primary" data-act="run">Apply</button></div>
      <button class="icon-btn" title="Refresh" data-act="run">${ic('refresh')}</button>
    </div>
  </div>
  <div class="tabs" id="reports" role="tablist" aria-label="Report type"></div>
  <div class="card toolbar">
    <div class="dd" id="dd-metrics"><button class="dd-btn" data-dd="metrics">${ic('bars', 'sm')} Metrics <span class="count" id="cMetrics"></span></button>
      <div class="dd-panel hidden"><div class="search"><input placeholder="Search metrics…" data-search="metrics"></div>
        <div class="dd-list" id="listMetrics">${me.metrics.map((m) => `<label class="opt" data-text="${esc(m.label.toLowerCase())}" title="${esc(HELP[m.id] || '')}"><input type="checkbox" data-m="${m.id}"> ${esc(m.label)}</label>`).join('')}</div>
        <div class="dd-foot"><button class="btn small" data-act="allMetrics">Select all</button><button class="btn small primary" data-act="applyClose">Apply</button></div></div></div>
    <div class="dd" id="dd-dims"><button class="dd-btn" data-dd="dims">${ic('layers', 'sm')} Break down by <span class="count" id="cDims"></span></button>
      <div class="dd-panel hidden"><div class="search"><input placeholder="Search dimensions…" data-search="dims"></div>
        <div class="dd-list" id="listDims">${Object.entries(groupBy(me.dimensions)).map(([g, l]) => `<div class="dd-group">${esc(g)}</div>${l.map((d) => `<label class="opt" data-text="${esc(d.label.toLowerCase())}"><input type="checkbox" data-d="${d.id}"> ${esc(d.label)}</label>`).join('')}`).join('')}</div>
        <div class="dd-foot"><button class="btn small" data-act="clearDims">Clear</button><button class="btn small primary" data-act="applyClose">Apply</button></div></div></div>
    <div class="dd" id="dd-filter"><button class="dd-btn" data-dd="filter">${ic('filter', 'sm')} Add filter</button>
      <div class="dd-panel wide hidden"><div class="seg" id="fbTabs" style="margin-bottom:10px"><button data-fb="dim" class="on">Dimension</button><button data-fb="metric">Metric value</button></div><div id="fbBody"></div></div></div>
    <div class="dd" id="dd-views"><button class="dd-btn" data-dd="views">${ic('bookmark', 'sm')} Views</button>
      <div class="dd-panel hidden"><div id="viewsList"></div><div class="dd-foot" style="border:0;padding:0;margin-top:8px"><input id="viewName" placeholder="Name this view…"><button class="btn small primary" data-act="saveView">Save</button></div></div></div>
    <span class="sp"></span>
    <label class="note" style="cursor:pointer"><input type="checkbox" id="cmp" ${q.compare ? 'checked' : ''}> Compare to previous period</label>
  </div>
  <div class="chips" id="chips"></div>
  <div id="out"><div class="kpis"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div></div>`;
  $('#cmp').onchange = (e) => { q.compare = e.target.checked; run(); };
  $('#dStart').onchange = (e) => (q.start = e.target.value); $('#dEnd').onchange = (e) => (q.end = e.target.value);
  syncToolbar(); renderFilterBuilder(); renderViews();
}
function syncToolbar() {
  $$('#listMetrics input').forEach((i) => (i.checked = q.metrics.includes(i.dataset.m)));
  $$('#listDims input').forEach((i) => (i.checked = q.dimensions.includes(i.dataset.d)));
  $('#cMetrics').textContent = q.metrics.length; $('#cDims').textContent = q.dimensions.length;
  const reps = availableReports(); const cur = reps.find((r) => sameDims(reportDims(r), q.dimensions));
  $('#reports').innerHTML = reps.map((r) => `<button role="tab" aria-selected="${r === cur}" class="tab ${r === cur ? 'on' : ''}" data-report="${r[0]}">${r[1]}</button>`).join('') + (cur ? '' : '<button class="tab on" role="tab" aria-selected="true">Custom</button>');
  $$('#presets button').forEach((b) => b.classList.toggle('on', b.dataset.preset === q.preset));
  $('#customDates').classList.toggle('hidden', q.preset !== 'CUSTOM');
  $('#dStart').value = q.start; $('#dEnd').value = q.end;
  const chips = q.filters.map((f, i) => `<span class="fchip">${esc(dimLabel(f.dimension))} <i>${esc(opLabel(f.operator))}</i> ${esc(f.value)}<button data-del="${i}" aria-label="Remove">✕</button></span>`)
    .concat(q.mfilters.map((f, i) => `<span class="fchip">${esc(metLabel(f.metric))} <i>${esc(opLabel(f.operator))}</i> ${esc(f.value)}<button data-delm="${i}" aria-label="Remove">✕</button></span>`));
  $('#chips').innerHTML = chips.join('') + (chips.length ? '<button class="btn small" data-act="clearFilters">Clear all</button>' : '');
  $('#chips').classList.toggle('hidden', !chips.length);
}
function renderFilterBuilder() {
  $$('#fbTabs button').forEach((b) => b.classList.toggle('on', b.dataset.fb === fbMode));
  const sel = (id, list) => `<select id="${id}">${list.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>`;
  $('#fbBody').innerHTML = fbMode === 'dim'
    ? `<div class="fb-row">${sel('fbField', me.dimensions.map((d) => [d.id, d.label]))}<div class="two">${sel('fbOp', OPS)}<input id="fbVal" list="valuesList" placeholder="Value"></div>
       <button class="btn primary" data-act="addFilter">${ic('plus', 'sm')} Add filter</button><div class="note">Same-field filters are OR'ed; different fields are AND'ed.</div></div>`
    : `<div class="fb-row">${sel('fbField', me.metrics.map((m) => [m.id, m.label]))}<div class="two">${sel('fbOp', MOPS)}<input id="fbVal" type="number" step="any" placeholder="Number"></div>
       <button class="btn primary" data-act="addFilter">${ic('plus', 'sm')} Add filter</button><div class="note">Keeps only rows where the metric matches, e.g. clicks &gt; 100.</div></div>`;
  if (fbMode === 'dim') loadValues();
}
async function loadValues() {
  const f = $('#fbField'); if (!f) return; const dim = f.value, dl = $('#valuesList'); dl.innerHTML = '';
  try { const j = await api('/values?dimension=' + encodeURIComponent(dim)); if ($('#fbField') && $('#fbField').value === dim) dl.innerHTML = j.values.map((x) => `<option value="${esc(x)}">`).join(''); } catch { /* optional */ }
}
const viewsKey = () => 'views:' + me.user.id;
const getViews = () => { try { return JSON.parse(store.get(viewsKey()) || '[]'); } catch { return []; } };
function renderViews() {
  const v = getViews();
  $('#viewsList').innerHTML = v.length ? v.map((x, i) => `<div class="opt" data-view="${i}"><span style="flex:1">${esc(x.name)}</span><button class="btn small danger" data-viewdel="${i}">✕</button></div>`).join('') : '<div class="note" style="padding:6px">No saved views yet.</div>';
}

/* ---------- run ---------- */
const schedule = () => { clearTimeout(runTimer); runTimer = setTimeout(run, 250); };
function body(extra = {}) {
  return { metrics: q.metrics, dimensions: q.dimensions, limit: q.limit, dateRange: { preset: q.preset, start: q.start, end: q.end },
    filters: q.filters, metricFilters: q.mfilters, ...extra };
}
async function run() {
  if (!q.metrics.length) { toast('Pick at least one metric'); return; }
  $('#out').innerHTML = '<div class="kpis"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>';
  try {
    last = await api('/report', { method: 'POST', body: body() }); prev = null; sort = null; page = 0; tableSearch = '';
    if (!chartMetric || !q.metrics.includes(chartMetric)) chartMetric = q.metrics[0];
    if (q.compare && last.totals && !q.mfilters.length) {
      const d = (s) => new Date(s + 'T00:00:00Z'), iso = (x) => x.toISOString().slice(0, 10);
      const len = last.range.days != null ? last.range.days : Math.round((d(last.range.end) - d(last.range.start)) / 864e5) + 1;
      const pe = new Date(d(last.range.start) - 864e5), ps = new Date(pe - (len - 1) * 864e5);
      try { prev = (await api('/report', { method: 'POST', body: body({ dimensions: [], dateRange: { preset: 'CUSTOM', start: iso(ps), end: iso(pe) } }) })).totals; } catch { prev = null; }
    }
    const nf = q.filters.length + q.mfilters.length;
    $('#sub').textContent = `${prettyRange(last.range.start, last.range.end)}` + (nf ? ` · ${nf} filter${nf > 1 ? 's' : ''} applied` : ' · all data you have access to') + (q.compare && prev ? ' · compared with the previous period' : '');
    syncToolbar(); renderResult();
  } catch (err) { syncToolbar(); $('#out').innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
}

function spark(vals, color) {
  if (vals.length < 2) return '';
  const w = 200, h = 34, max = Math.max(...vals), min = Math.min(...vals), rng = max - min || 1;
  const pts = vals.map((x, i) => [(i / (vals.length - 1)) * w, h - 3 - ((x - min) / rng) * (h - 8)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${line} L${w} ${h} L0 ${h}Z" fill="${color}" opacity=".12"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke" pathLength="1"/></svg>`;
}
// animate headline numbers from 0 to their value (skipped when the user prefers reduced motion)
function countUps(root) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.querySelectorAll('[data-raw]').forEach((el) => {
    const to = Number(el.dataset.raw), col = { format: el.dataset.format }, cur = el.dataset.cur, t0 = Date.now() + 120;
    if (!isFinite(to)) return;
    const iv = setInterval(() => {
      const p = Math.min(1, Math.max(0, (Date.now() - t0) / 1100)), e = 1 - Math.pow(1 - p, 4);
      el.textContent = fmt(p >= 1 ? to : to * e, col, cur);
      if (p >= 1) clearInterval(iv);
    }, 30);
  });
}
function timeRows() {
  const t = last.columns.find((c) => c.type === 'dimension' && ['DATE', 'WEEK', 'MONTH'].includes(c.id)); if (!t || last.columns.filter((c) => c.type === 'dimension').length !== 1) return null;
  return last.rows.slice().sort((a, b) => (a[t.id] > b[t.id] ? 1 : -1));
}
function renderResult() {
  const r = last, cur = r.currency, metrics = r.columns.filter((c) => c.type === 'metric'), tr = timeRows();
  const kpis = r.totals ? metrics.slice(0, 8).map((c, i) => {
    const color = `var(${KC[i % 6]})`; let dl = '';
    if (prev && prev[c.id] != null) {
      const p = prev[c.id], cu = r.totals[c.id], pc = p ? ((cu - p) / p) * 100 : null;
      dl = pc == null ? '' : `<span class="delta ${Math.abs(pc) < 0.05 ? 'flat' : pc > 0 ? 'up' : 'down'}">${pc > 0 ? '▲' : pc < 0 ? '▼' : ''} ${Math.abs(pc).toFixed(1)}%</span>`;
    }
    return `<div class="card kpi" style="--kc:${color}"><div class="kpi-top"><div class="badge-ic">${ic(metricIcon(c.id))}</div>${dl}</div>
      <div class="l">${esc(c.label)}${helpTip(c.id)}</div><div class="v">${esc(fmt(r.totals[c.id], c, cur))}</div>${tr ? spark(tr.map((x) => x[c.id]), color) : ''}</div>`;
  }).join('') : '';
  if (!r.rows.length) {
    $('#out').innerHTML = `<div class="card empty-state">${ic('search')}<h3>No data for this selection</h3><p>Nothing matched your date range and filters. Try a longer date range or remove a filter.</p>
      <div class="head-actions" style="justify-content:center">${q.filters.length + q.mfilters.length ? '<button class="btn primary" data-act="clearFilters">Clear all filters</button>' : ''}<button class="btn" data-preset="LAST_90_DAYS">Show last 90 days</button></div></div>`;
    return;
  }
  const isTime = !!tr, firstDim = r.columns.find((c) => c.type === 'dimension');
  $('#out').innerHTML = `${kpis ? `<div class="kpis">${kpis}</div>` : ''}
  <div class="card mb"><div class="card-head"><h3>${isTime ? 'Trend over time' : firstDim ? 'Top by ' + esc(firstDim.label.toLowerCase()) : 'Overview'}</h3><span class="sp"></span><div class="metric-pills" id="mpills">${metrics.map((c) => `<button class="pill ${c.id === chartMetric ? 'on' : ''}" data-cm="${c.id}">${esc(c.label)}</button>`).join('')}</div>
    <div class="seg" id="ctype"><button data-ct="auto" class="on">Auto</button><button data-ct="bar">Bar</button><button data-ct="line">Line</button></div></div>
    <div class="chart-wrap"><canvas id="chart"></canvas></div></div>
  <div class="card"><div class="card-head"><h3>Data</h3><span class="sp"></span>
    <div class="searchbox">${ic('search', 'sm')}<input id="tsearch" placeholder="Search rows…"></div>
    ${me.effective.canExport ? `<button class="btn small" data-act="csv">${ic('download', 'sm')} Export CSV</button>` : ''}</div>
    <div class="tbl"><table id="tbl"></table></div><div class="pager" id="pager"></div></div>`;
  $('#tsearch').oninput = (e) => { tableSearch = e.target.value.toLowerCase(); page = 0; drawTable(); };
  drawChart(); drawTable();
}
let chartType = 'auto';
function drawChart() {
  const r = last; if (!r || !$('#chart')) return;
  const col = r.columns.find((c) => c.id === chartMetric) || r.columns.find((c) => c.type === 'metric'), dims = r.columns.filter((c) => c.type === 'dimension');
  const time = dims.length && ['DATE', 'WEEK', 'MONTH'].includes(dims[0].id);
  let rows = r.rows.slice();
  rows = time ? rows.sort((a, b) => (a[dims[0].id] > b[dims[0].id] ? 1 : -1)) : rows.sort((a, b) => b[col.id] - a[col.id]).slice(0, 20);
  const type = chartType === 'auto' ? (time && dims.length === 1 ? 'line' : 'bar') : chartType;
  const cs = getComputedStyle(document.documentElement), accent = cs.getPropertyValue('--accent').trim(), accent2 = cs.getPropertyValue('--accent-2').trim(), grid = cs.getPropertyValue('--grid').trim(), ink = cs.getPropertyValue('--muted').trim();
  if (chart) chart.destroy();
  chart = new Chart($('#chart'), {
    type, data: { labels: rows.map((x) => (dims.length ? dims.map((d) => x[d.id]).join(' · ') : 'Total')), datasets: [{
      label: col.label, data: rows.map((x) => x[col.id]), borderColor: accent, borderWidth: 2.2, tension: 0.35, pointRadius: rows.length > 45 ? 0 : 3, pointHoverRadius: 5, fill: type === 'line', borderRadius: 6,
      backgroundColor: (c) => { const a = c.chart.chartArea; if (!a) return accent; const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, type === 'line' ? accent + '55' : accent); g.addColorStop(1, type === 'line' ? accent + '00' : accent2 + 'cc'); return g; } }] },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { padding: 10, cornerRadius: 8, callbacks: { label: (c) => ` ${col.label}: ${fmt(c.parsed.y, col, r.currency)}` } } },
      scales: { y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: ink, callback: (v) => fmt(v, col, r.currency, true) } }, x: { grid: { display: false }, ticks: { color: ink, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } } } },
  });
}
function visibleRows() {
  let rows = last.rows.slice(); const dims = last.columns.filter((c) => c.type === 'dimension');
  if (tableSearch) rows = rows.filter((r) => dims.some((d) => String(r[d.id]).toLowerCase().includes(tableSearch)));
  if (sort) rows.sort((a, b) => (a[sort.id] > b[sort.id] ? 1 : a[sort.id] < b[sort.id] ? -1 : 0) * sort.dir);
  return rows;
}
const PAGE = 50;
function drawTable() {
  const r = last, t = $('#tbl'), all = visibleRows(), pages = Math.max(1, Math.ceil(all.length / PAGE)); page = Math.min(page, pages - 1);
  const rows = all.slice(page * PAGE, page * PAGE + PAGE);
  const barCol = (sort && r.columns.find((c) => c.id === sort.id && c.type === 'metric')) || r.columns.find((c) => c.type === 'metric');
  const max = Math.max(...all.map((x) => x[barCol.id] || 0), 0) || 1;
  t.innerHTML = `<thead><tr>${r.columns.map((c) => `<th data-sort="${c.id}" class="${c.type === 'metric' ? 'num' : ''}">${esc(c.label)}${sort && sort.id === c.id ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((row) => `<tr>${r.columns.map((c) => c.type === 'metric'
    ? `<td class="num ${c.id === barCol.id ? 'bar' : ''}" ${c.id === barCol.id ? `style="--w:${Math.max(0, (row[c.id] / max) * 100).toFixed(1)}%"` : ''}>${esc(fmt(row[c.id], c, r.currency))}</td>` : `<td>${esc(row[c.id])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" class="empty">No data for this selection.</td></tr>`}</tbody>
  ${r.totals ? `<tfoot><tr>${r.columns.map((c, i) => `<td class="${c.type === 'metric' ? 'num' : ''}">${c.type === 'metric' ? esc(fmt(r.totals[c.id], c, r.currency)) : i === 0 ? 'Total' : ''}</td>`).join('')}</tr></tfoot>` : ''}`;
  $('#pager').innerHTML = `<span>${all.length.toLocaleString()} rows</span><span class="sp"></span>${pages > 1 ? `<button class="btn small" data-pg="-1" ${page === 0 ? 'disabled' : ''}>Prev</button><span>${page + 1} / ${pages}</span><button class="btn small" data-pg="1" ${page >= pages - 1 ? 'disabled' : ''}>Next</button>` : ''}`;
}
function exportCsv() {
  const r = last; const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const lines = [r.columns.map((c) => cell(c.label)).join(',')].concat(visibleRows().map((row) => r.columns.map((c) => cell(row[c.id])).join(',')));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  a.download = `adsense_${r.range.start}_${r.range.end}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

/* ---------- global events ---------- */
function closeDDs() { $$('.dd.open').forEach((d) => { d.classList.remove('open'); d.querySelector('.dd-panel').classList.add('hidden'); }); }
document.addEventListener('click', async (e) => {
  const t = e.target, el = (s) => t.closest(s);
  const tab = el('[data-t]'); if (tab) return showTab(tab.dataset.t);
  const ddb = el('[data-dd]');
  if (ddb) { const dd = ddb.parentElement, open = dd.classList.contains('open'); closeDDs(); if (!open) { dd.classList.add('open'); dd.querySelector('.dd-panel').classList.remove('hidden'); } return; }
  if (!el('.dd')) closeDDs();
  const pr = el('[data-preset]'); if (pr) { q.preset = pr.dataset.preset; syncToolbar(); if (q.preset !== 'CUSTOM') run(); return; }
  const rp = el('[data-report]'); if (rp) { q.dimensions = reportDims(REPORTS.find((r) => r[0] === rp.dataset.report)); chartType = 'auto'; syncToolbar(); return run(); }
  const fb = el('[data-fb]'); if (fb) { fbMode = fb.dataset.fb; renderFilterBuilder(); return; }
  const cm = el('[data-cm]'); if (cm) { chartMetric = cm.dataset.cm; $$('#mpills .pill').forEach((p) => p.classList.toggle('on', p.dataset.cm === chartMetric)); return drawChart(); }
  const ct = el('[data-ct]'); if (ct) { chartType = ct.dataset.ct; $$('#ctype button').forEach((b) => b.classList.toggle('on', b === ct)); return drawChart(); }
  const so = el('[data-sort]'); if (so) { sort = { id: so.dataset.sort, dir: sort && sort.id === so.dataset.sort ? -sort.dir : -1 }; return drawTable(); }
  const pg = el('[data-pg]'); if (pg) { page += +pg.dataset.pg; return drawTable(); }
  if (t.dataset && t.dataset.del !== undefined) { q.filters.splice(+t.dataset.del, 1); syncToolbar(); return schedule(); }
  if (t.dataset && t.dataset.delm !== undefined) { q.mfilters.splice(+t.dataset.delm, 1); syncToolbar(); return schedule(); }
  const vd = el('[data-viewdel]'); if (vd) { const v = getViews(); v.splice(+vd.dataset.viewdel, 1); store.set(viewsKey(), JSON.stringify(v)); return renderViews(); }
  const vw = el('[data-view]'); if (vw) { Object.assign(q, JSON.parse(JSON.stringify(getViews()[+vw.dataset.view].q))); closeDDs(); syncToolbar(); return run(); }
  const act = (el('[data-act]') || {}).dataset; if (!act) return;
  switch (act.act) {
    case 'run': closeDDs(); return run();
    case 'applyClose': closeDDs(); return run();
    case 'allMetrics': q.metrics = me.metrics.map((m) => m.id); return syncToolbar();
    case 'clearDims': q.dimensions = []; return syncToolbar();
    case 'clearFilters': q.filters = []; q.mfilters = []; syncToolbar(); return schedule();
    case 'addFilter': {
      const v = $('#fbVal').value.trim(), f = $('#fbField').value, o = $('#fbOp').value; if (v === '') return;
      if (fbMode === 'dim') q.filters.push({ dimension: f, operator: o, value: v }); else q.mfilters.push({ metric: f, operator: o, value: v });
      $('#fbVal').value = ''; syncToolbar(); return schedule();
    }
    case 'saveView': { const n = $('#viewName').value.trim(); if (!n) return; const v = getViews(); v.push({ name: n, q: JSON.parse(JSON.stringify(q)) }); store.set(viewsKey(), JSON.stringify(v)); $('#viewName').value = ''; renderViews(); return toast('View saved'); }
    case 'csv': return exportCsv();
    case 'closeModal': return closeModal();
    case 'confirmYes': { const cb = confirmBox.cb; closeModal(); return cb && cb(); }
    case 'tpl': return applyTemplate(act.tpl);
    case 'pwSave':
      try { await api('/me/password', { method: 'POST', body: { current: $('#pw1').value, next: $('#pw2').value } }); closeModal(); toast('Password updated'); } catch (err) { $('#mErr').textContent = err.message; }
  }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.m) { q.metrics = t.checked ? [...q.metrics, t.dataset.m] : q.metrics.filter((x) => x !== t.dataset.m); syncToolbar(); }
  if (t.dataset.d) { q.dimensions = t.checked ? [...q.dimensions, t.dataset.d] : q.dimensions.filter((x) => x !== t.dataset.d); syncToolbar(); }
  if (t.id === 'fbField' && fbMode === 'dim') loadValues();
});
document.addEventListener('input', (e) => {
  const s = e.target.dataset.search; if (!s) return; const v = e.target.value.toLowerCase();
  $$((s === 'metrics' ? '#listMetrics' : '#listDims') + ' .opt').forEach((o) => o.classList.toggle('hidden', !o.dataset.text.includes(v)));
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'fbVal') { e.preventDefault(); document.querySelector('[data-act=addFilter]').click(); } if (e.key === 'Escape') { closeDDs(); closeModal(); } });

/* ---------- people: admin manages sub-admins; managers manage their own team ---------- */
const isAdminUser = () => me.user.role === 'admin';
async function loadUsers() {
  const v = $('#view-users'), admin = isAdminUser();
  try {
    const { users, limit } = await api('/users');
    const totM = (admin ? me.allMetrics : me.metrics).length, totD = (admin ? me.allDimensions : me.dimensions).length;
    const n = (x, tot) => (x === '*' ? 'All' : `${(x || []).length}${tot ? '/' + tot : ''}`);
    // admin sees sub-admins with their team members nested underneath
    const subs = users.filter((u) => u.role !== 'admin'), order = [];
    if (admin) subs.filter((u) => u.role === 'subadmin').forEach((s) => { order.push(s); subs.filter((m) => m.createdBy === s.id && m.role === 'member').forEach((m) => order.push(m)); });
    else subs.forEach((m) => order.push(m));
    const noun = admin ? 'sub-admin' : 'team member', full = !admin && limit != null && users.length >= limit;
    v.innerHTML = `<div class="page-head"><div><h1 class="page-title">${admin ? 'Sub-admins' : 'My team'}</h1>
      <div class="page-sub">${admin ? 'Create sub-admins, choose which sites, data and filters they can access, and whether they can add their own team.' : `Add people to your team and give each one access to specific sites. You can only share what you can see yourself. Seats used: ${users.length} of ${limit}.`}</div></div>
      <div class="head-actions"><button class="btn primary" id="newUser" ${full ? 'disabled title="Your team is full"' : ''}>${ic('plus', 'sm')} New ${noun}</button></div></div>
    <div class="card"><div class="tbl"><table><thead><tr><th>Name</th><th>Username</th><th>Status</th>${admin ? '<th>Role</th>' : ''}<th>Metrics</th><th>Dimensions</th><th>Sites</th><th>Limits</th><th>Last login</th><th></th></tr></thead><tbody>
    ${order.map((u) => { const p = u.permissions || {}, mem = u.role === 'member';
      const role = mem ? `<span class="tag grey">Team member of ${esc(u.createdByName || '?')}</span>` : `<span class="tag blue">Sub-admin</span>${p.canManageUsers ? ` <span class="tag" title="Can add up to ${p.maxUsers || 10} team members">Manages team${u.teamSize ? ' · ' + u.teamSize : ''}</span>` : ''}`;
      return `<tr><td>${mem && admin ? '<span class="muted">↳</span> ' : ''}<b>${esc(u.name)}</b></td><td>${esc(u.username)}</td><td><span class="tag ${u.active ? '' : 'off'}">${u.active ? 'Active' : 'Disabled'}</span></td>${admin ? `<td>${role}</td>` : ''}
      <td>${n(p.metrics, totM)}</td><td>${n(p.dimensions, totD)}</td><td>${n(p.sites)}</td><td class="muted">${p.maxDays ? p.maxDays + 'd ' : ''}${p.canExport ? 'export' : ''}${!p.maxDays && !p.canExport ? '–' : ''}</td>
      <td class="muted">${u.lastLogin ? new Date(u.lastLogin).toLocaleString() : 'never'}</td>
      <td><button class="btn small" data-edit="${u.id}">Edit</button> <button class="btn small" data-toggle="${u.id}">${u.active ? 'Disable' : 'Enable'}</button> <button class="btn small danger" data-rm="${u.id}">Delete</button></td></tr>`; }).join('')
      || `<tr><td colspan="${admin ? 10 : 9}" class="empty">${admin ? 'No sub-admins yet. Create one and choose what they can see.' : 'Your team is empty. Add someone and pick the sites they can manage.'}</td></tr>`}
    </tbody></table></div></div>`;
    const nb = $('#newUser'); if (nb) nb.onclick = () => userForm(null);
    v.onclick = async (e) => {
      const b = e.target.closest('button'); const d = b ? b.dataset : {};
      try {
        if (d.edit) userForm(users.find((u) => u.id === d.edit));
        if (d.toggle) {
          const u = users.find((x) => x.id === d.toggle);
          const go = async () => { try { await api('/users/' + u.id, { method: 'PATCH', body: { active: !u.active } }); toast(u.active ? 'Access disabled' : 'Access restored'); loadUsers(); } catch (err) { toast(err.message); } };
          if (u.active) confirmBox('Disable ' + u.name + '?', (u.teamSize ? `Their ${u.teamSize} team member(s) will lose access too. ` : '') + 'They will be signed out and unable to log in until you enable them again.', 'Disable', go); else go();
        }
        if (d.rm) {
          const u = users.find((x) => x.id === d.rm);
          confirmBox('Delete ' + u.name + '?', (u.teamSize ? `This also deletes their ${u.teamSize} team member(s). ` : '') + 'This permanently removes the account. This cannot be undone.', 'Delete', async () => { try { await api('/users/' + u.id, { method: 'DELETE' }); toast('Deleted'); loadUsers(); } catch (err) { toast(err.message); } });
        }
      } catch (err) { toast(err.message); }
    };
  } catch (err) { v.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
}
const chk = (kind, id, label, on) => `<label class="opt"><input type="checkbox" data-pk="${kind}" value="${esc(id)}" ${on ? 'checked' : ''}> ${esc(label)}</label>`;
async function userForm(u) {
  const admin = isAdminUser(), eff = me.effective, noun = admin ? 'sub-admin' : 'team member';
  const srcM = admin ? me.allMetrics : me.metrics, srcD = admin ? me.allDimensions : me.dimensions;
  const canAllM = admin || eff.metrics === '*', canAllD = admin || eff.dimensions === '*', canAllS = admin || eff.sites === '*';
  const teamSection = admin && (!u || u.role === 'subadmin');
  const p = u ? u.permissions : { metrics: [], dimensions: [], sites: [], maxDays: admin ? null : eff.maxDays, canExport: false, canManageUsers: false, maxUsers: 10, finance: false, apps: [] };
  const finSection = admin || eff.finance, canAllA = admin || eff.apps === '*';
  let appList = []; if (finSection) { try { appList = (await api('/apps')).apps; } catch { /* optional */ } }
  const apps0 = p.apps === '*' ? [] : p.apps || [];
  let siteVals = []; try { siteVals = (await api('/sites')).sites; } catch { /* optional */ }
  const sites = p.sites === '*' ? [] : p.sites; siteVals = [...new Set([...siteVals, ...sites])];
  const all = (x) => x === '*';
  const list = (kind, items, sel) => Object.entries(groupBy(items)).map(([g, l]) => `<div class="dd-group">${esc(g)}</div>${l.map((x) => chk(kind, x.id, x.label, all(sel) || sel.includes(x.id))).join('')}`).join('');
  modal(`<h2>${u ? 'Edit' : 'New'} ${noun}</h2>
  <div class="two"><label class="fld">Full name<input id="uName2" value="${esc(u ? u.name : '')}"></label><label class="fld">Username<input id="uUser" value="${esc(u ? u.username : '')}" ${u ? 'disabled' : ''}></label></div>
  <label class="fld">${u ? 'New password (leave blank to keep)' : 'Password (min 8)'}<input id="uPass" type="password" autocomplete="new-password"></label>
  <div class="sec-h">Sites they can manage</div>
  ${canAllS ? '<label class="opt"><input type="checkbox" id="allS" ' + (all(p.sites) ? 'checked' : '') + '> <b>All sites</b></label>' : '<div class="note" style="margin-bottom:6px">You can only choose from the sites you have access to.</div>'}
  <div class="scroll" id="ps">${siteVals.map((s) => chk('ps', s, s, sites.includes(s))).join('') || '<div class="note">No sites found yet.</div>'}</div>
  ${admin ? '<label class="fld">Other sites (comma separated)<input id="extraSites" placeholder="example.com, other.com"></label>' : ''}
  <div class="sec-h">Quick start: pick a role, then fine-tune below</div>
  <div class="tpls">
    <button class="tpl" data-act="tpl" data-tpl="earnings"><b>Earnings viewer</b><span>Revenue and RPM by date, site and country</span></button>
    <button class="tpl" data-act="tpl" data-tpl="traffic"><b>Traffic analyst</b><span>Page views, impressions, clicks and CTR with all breakdowns</span></button>
    <button class="tpl" data-act="tpl" data-tpl="full"><b>Everything I can see</b><span>${admin ? 'Every metric and filter' : 'All the metrics and filters you have'}, limited to the sites chosen</span></button>
  </div>
  <div class="sec-h">Metrics they can see</div>${canAllM ? `<label class="opt"><input type="checkbox" id="allM" ${all(p.metrics) ? 'checked' : ''}> <b>All metrics</b></label>` : ''}
  <div class="scroll" id="pm">${list('pm', srcM.map((m) => ({ ...m, group: 'Metrics' })), p.metrics)}</div>
  <div class="sec-h">Dimensions &amp; filters they can use</div>${canAllD ? `<label class="opt"><input type="checkbox" id="allD" ${all(p.dimensions) ? 'checked' : ''}> <b>All dimensions</b></label>` : ''}
  <div class="scroll" id="pd">${list('pd', srcD, p.dimensions)}</div>
  <div class="two"><label class="fld">Max days per report ${!admin && eff.maxDays ? `(up to ${eff.maxDays})` : '(blank = unlimited)'}<input id="uDays" type="number" min="1" ${!admin && eff.maxDays ? `max="${eff.maxDays}" required` : ''} value="${p.maxDays || ''}"></label>
  <label class="opt" style="margin-top:18px"><input type="checkbox" id="uExport" ${p.canExport ? 'checked' : ''} ${!admin && !eff.canExport ? 'disabled' : ''}> Can export CSV / Excel</label></div>
  ${teamSection ? `<div class="sec-h">Team management</div>
  <label class="opt"><input type="checkbox" id="uMgr" ${p.canManageUsers ? 'checked' : ''}> <b>Can add their own team members</b></label>
  <div class="note" style="margin:2px 0 8px 25px">They can only share the sites, metrics and filters they have themselves. If you reduce their access, their team is reduced too.</div>
  <label class="fld" style="max-width:240px">Max team size<input id="uMax" type="number" min="1" max="500" value="${p.maxUsers || 10}"></label>` : ''}
  ${finSection ? `<div class="sec-h">Finance access</div>
  <label class="opt"><input type="checkbox" id="uFin" ${p.finance ? 'checked' : ''} ${!admin && !eff.finance ? 'disabled' : ''}> <b>Can see the Finance sheet</b> <span class="muted">(revenue, expense, GST, net profit)</span></label>
  ${canAllA ? '<label class="opt"><input type="checkbox" id="allA" ' + (all(p.apps) ? 'checked' : '') + '> <b>All apps</b></label>' : ''}
  <div class="scroll" id="pa">${appList.map((a) => chk('pa', a.id, a.name, apps0.includes(a.id))).join('') || '<div class="note">No apps yet. Add them in the Apps page first.</div>'}</div>` : ''}
  <div class="note permsum" id="permSummary"></div>
  <div class="err" id="mErr"></div><div class="head-actions" style="justify-content:flex-end"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" id="uSave">${u ? 'Save changes' : 'Create ' + noun}</button></div>`);
  const isOn = (sel) => { const e = $(sel); return !!(e && e.checked); };
  const sync = (cb, box) => { const e = $(cb); if (!e) return; const f = () => $$(box + ' input').forEach((i) => { i.disabled = e.checked; }); e.onchange = f; f(); };
  sync('#allM', '#pm'); sync('#allD', '#pd'); sync('#allS', '#ps'); sync('#allA', '#pa');
  const extraN = () => (admin ? $('#extraSites').value.split(',').filter((x) => x.trim()).length : 0);
  const summary = () => {
    const c = (box, a) => (isOn(a) ? 'all' : $$(box + ' input:checked').length);
    const nSites = isOn('#allS') ? 1 : $$('#ps input:checked').length + extraN();
    const s = isOn('#allS') ? 'all sites' : `${nSites} site(s)`;
    $('#permSummary').style.background = nSites ? '' : 'var(--warning-soft)'; $('#permSummary').style.color = nSites ? '' : 'var(--warning)';
    if (!nSites) { $('#permSummary').textContent = '⚠ No sites selected: this person will not see any data until you pick at least one site.'; return; }
    $('#permSummary').textContent = `This person will see ${c('#pm', '#allM')} metric(s) and ${c('#pd', '#allD')} dimension(s) for ${s}.`;
  };
  $('#modalBody').onchange = summary; if ($('#extraSites')) $('#extraSites').oninput = summary; summary();
  window.applyTemplate = (name) => {
    const E = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS_RPM', 'IMPRESSIONS_RPM', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'COST_PER_CLICK'];
    const T = ['PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'AD_REQUESTS', 'AD_REQUESTS_COVERAGE', 'PAGE_VIEWS_RPM'];
    const D1 = ['DATE', 'WEEK', 'MONTH', me.scopeDimension, 'COUNTRY_NAME'];
    const D2 = [...D1, 'PLATFORM_TYPE_NAME', 'AD_UNIT_NAME', 'AD_FORMAT_NAME', 'PRODUCT_NAME', 'CUSTOM_CHANNEL_NAME'];
    const set = (allSel, box, ids) => { const a = $(allSel); if (a) { a.checked = ids === '*'; a.onchange(); } if (ids !== '*' || !a) $$(box + ' input').forEach((i) => (i.checked = ids === '*' || ids.includes(i.value))); };
    const exp = $('#uExport'), setExp = (x) => { if (!exp.disabled) exp.checked = x; };
    if (name === 'earnings') { set('#allM', '#pm', E); set('#allD', '#pd', D1); setExp(false); }
    if (name === 'traffic') { set('#allM', '#pm', T); set('#allD', '#pd', D2); setExp(true); }
    if (name === 'full') { set('#allM', '#pm', '*'); set('#allD', '#pd', '*'); setExp(true); }
    $$('.tpl').forEach((b) => b.classList.toggle('on', b.dataset.tpl === name)); summary();
  };
  $('#uSave').onclick = async () => {
    const vals = (box) => $$(box + ' input:checked').map((i) => i.value);
    const extra = admin ? $('#extraSites').value.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const permissions = { metrics: isOn('#allM') ? '*' : vals('#pm'), dimensions: isOn('#allD') ? '*' : vals('#pd'),
      sites: isOn('#allS') ? '*' : [...new Set([...vals('#ps'), ...extra])], maxDays: parseInt($('#uDays').value, 10) || null, canExport: $('#uExport').checked };
    permissions.finance = isOn('#uFin'); permissions.apps = isOn('#allA') ? '*' : vals('#pa');
    if (teamSection) { permissions.canManageUsers = isOn('#uMgr'); permissions.maxUsers = parseInt($('#uMax').value, 10) || 10; }
    try {
      if (u) await api('/users/' + u.id, { method: 'PATCH', body: { name: $('#uName2').value, permissions, ...($('#uPass').value ? { password: $('#uPass').value } : {}) } });
      else await api('/users', { method: 'POST', body: { name: $('#uName2').value, username: $('#uUser').value, password: $('#uPass').value, permissions } });
      closeModal(); toast('Saved'); loadUsers();
    } catch (err) { $('#mErr').textContent = err.message; }
  };
}
async function loadActivity() {
  const v = $('#view-activity');
  try {
    const { events } = await api('/audit');
    v.innerHTML = `<div class="page-head"><div><h1 class="page-title">Activity</h1><div class="page-sub">Recent sign-ins, reports and account changes.</div></div></div>
    <div class="card"><div class="tbl"><table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody>
    ${events.map((e) => `<tr><td>${new Date(e.t).toLocaleString()}</td><td>${esc(e.user)}</td><td><span class="tag">${esc(e.action)}</span></td><td class="muted">${esc(JSON.stringify(e.detail))}</td></tr>`).join('')}</tbody></table></div></div>`;
  } catch (err) { v.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
}

// start only after every script (reports, overview, finance, ...) has loaded
window.addEventListener('load', boot);
