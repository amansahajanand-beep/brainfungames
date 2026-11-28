/* Reports page: a detailed report builder (quick views, dimensions, metrics, filters, summary, chart, detail table, export).
   Loaded after app.js and reuses its helpers (me, api, esc, ic, fmt, toast, ...). Uses its own data-r* attributes so it never
   collides with the Overview page's handlers. All permission checks are enforced server-side by /api/report. */
const RQ = { preset: 'LAST_30_DAYS', start: '', end: '', dims: [], metrics: [], filters: [], mfilters: [] };
let RR = null, RP = null, rSort = null, rPage = 0, rSize = 50, rSearch = '', rDense = 'compact', rChart = null, rChartMetric = null;
let rToken = 0, rQuick = '', rFb = 'dim', rBuilderOpen = false, rReady = false, rLoading = false, rUpdated = null;

const R_PRESETS = PRESETS.filter((p) => p[0] !== 'CUSTOM').concat([['CUSTOM', 'Custom range']]);
const R_DEFAULT_METRICS = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'PAGE_VIEWS_RPM', 'COST_PER_CLICK'];
const R_QUICK = [
  ['today', 'Today', 'TODAY', ['DATE']], ['yesterday', 'Yesterday', 'YESTERDAY', ['DATE']], ['last7', 'Last 7 days', 'LAST_7_DAYS', ['DATE']],
  ['site', 'Revenue by site', null, ['@SCOPE'], 'ESTIMATED_EARNINGS'], ['country', 'Country performance', null, ['COUNTRY_NAME'], 'ESTIMATED_EARNINGS'],
  ['device', 'Device split', null, ['PLATFORM_TYPE_NAME'], 'ESTIMATED_EARNINGS'], ['unit', 'Ad unit performance', null, ['AD_UNIT_NAME'], 'ESTIMATED_EARNINGS'],
  ['sitecountry', 'Site × country', null, ['@SCOPE', 'COUNTRY_NAME'], 'ESTIMATED_EARNINGS'], ['best', 'Best days', null, ['DATE'], 'ESTIMATED_EARNINGS'],
];
const rDimIds = (d) => d.map((x) => (x === '@SCOPE' ? me.scopeDimension : x));
const rHaveM = (id) => me.metrics.some((m) => m.id === id);
const rHaveD = (id) => me.dimensions.some((d) => d.id === id);
const rQuickList = () => R_QUICK.filter((v) => rDimIds(v[3]).every(rHaveD));
const rSavedKey = () => 'rviews:' + me.user.id;
const rSaved = () => { try { return JSON.parse(store.get(rSavedKey()) || '[]'); } catch { return []; } };
const rSnap = () => JSON.parse(JSON.stringify(RQ));

function resetReports() { rReady = false; RR = RP = null; rSort = null; rQuick = ''; }

function rDefaults() {
  RQ.preset = 'LAST_30_DAYS'; RQ.start = RQ.end = ''; RQ.filters = []; RQ.mfilters = [];
  RQ.dims = rHaveD('DATE') ? ['DATE'] : [];
  RQ.metrics = R_DEFAULT_METRICS.filter(rHaveM); if (!RQ.metrics.length) RQ.metrics = me.metrics.slice(0, 5).map((m) => m.id);
  rQuick = rHaveD('DATE') ? 'last30' : '';
}
function rFromHash() {
  const m = /^#r=(.+)$/.exec(location.hash); if (!m) return false;
  try {
    const s = JSON.parse(decodeURIComponent(atob(m[1])));
    const strs = (a, ok) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && ok(x)) : []);
    RQ.preset = PRESETS.some((p) => p[0] === s.preset) ? s.preset : 'LAST_30_DAYS';
    RQ.start = /^\d{4}-\d\d-\d\d$/.test(s.start) ? s.start : ''; RQ.end = /^\d{4}-\d\d-\d\d$/.test(s.end) ? s.end : '';
    RQ.dims = strs(s.dims, rHaveD); RQ.metrics = strs(s.metrics, rHaveM);
    RQ.filters = (s.filters || []).filter((f) => f && rHaveD(f.dimension) && OPS.some((o) => o[0] === f.operator)).map((f) => ({ dimension: f.dimension, operator: f.operator, value: String(f.value) }));
    RQ.mfilters = (s.mfilters || []).filter((f) => f && rHaveM(f.metric) && MOPS.some((o) => o[0] === f.operator)).map((f) => ({ metric: f.metric, operator: f.operator, value: String(f.value) }));
    if (!RQ.metrics.length) return false; rQuick = ''; return true;
  } catch { return false; }
}

/* ---------- shell ---------- */
function renderReports() {
  const v = $('#view-reports');
  if (!me.metrics.length) { v.innerHTML = '<div class="card empty">No metrics have been enabled for your account yet. Ask an admin to grant access.</div>'; return; }
  if (rReady) return;
  rReady = true;
  const fromLink = rFromHash(); if (!fromLink) rDefaults();
  v.innerHTML = `
  <div class="page-head">
    <div><h1 class="page-title">Reports</h1><div class="page-sub" id="rSub">Build a detailed report: choose a period, how to group the data, and which numbers to show.</div></div>
    <div class="head-actions">
      <button class="btn" data-ra="link">${ic('link', 'sm')} Copy link</button>
      ${me.effective.canExport ? `<button class="btn" data-ra="csv">${ic('download', 'sm')} CSV</button><button class="btn" data-ra="xls">${ic('download', 'sm')} Excel</button>` : ''}
    </div>
  </div>
  <div class="quick-row"><span class="quick-label">Quick views</span><div class="pills" id="rQuick"></div></div>
  <div class="card builder" id="rBuilder"></div>
  <div id="rOut"></div>`;
  rBuilder(); rQuickDraw();
  if (me.metrics.length) rRun();
}
function rQuickDraw() {
  const list = [['last30', 'Last 30 days']].concat(rQuickList().map((v) => [v[0], v[1]]));
  $('#rQuick').innerHTML = list.map(([id, l]) => `<button class="pill ${rQuick === id ? 'on' : ''}" data-rquick="${id}">${esc(l)}</button>`).join('');
}
function rApplyQuick(id) {
  const v = id === 'last30' ? ['last30', '', 'LAST_30_DAYS', ['DATE']] : R_QUICK.find((x) => x[0] === id); if (!v) return;
  RQ.preset = v[2] || RQ.preset; if (v[2] !== 'CUSTOM') RQ.start = RQ.end = '';
  RQ.dims = rDimIds(v[3]).filter(rHaveD);
  RQ.metrics = R_DEFAULT_METRICS.filter(rHaveM); if (!RQ.metrics.length) RQ.metrics = me.metrics.slice(0, 5).map((m) => m.id);
  rQuick = id; rSort = v[4] && rHaveM(v[4]) ? { id: v[4], dir: -1 } : null;
  rBuilder(); rQuickDraw(); rRun(true);
}

/* ---------- builder ---------- */
function rBuilder() {
  const b = $('#rBuilder'); if (!b) return;
  const dimGroups = groupBy(me.dimensions), metGroups = groupBy(me.metrics);
  const chips = RQ.filters.map((f, i) => `<span class="fchip">${esc(dimLabel(f.dimension))} <i>${esc(opLabel(f.operator))}</i> ${esc(f.value)}<button data-rdel="${i}" aria-label="Remove filter">✕</button></span>`)
    .concat(RQ.mfilters.map((f, i) => `<span class="fchip">${esc(metLabel(f.metric))} <i>${esc(opLabel(f.operator))}</i> ${esc(f.value)}<button data-rdelm="${i}" aria-label="Remove filter">✕</button></span>`));
  const sel = (id, list) => `<select id="${id}">${list.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>`;
  const saved = rSaved();
  b.innerHTML = `
  <div class="card-head builder-head"><button class="link-btn" data-ra="toggle" aria-expanded="${rBuilderOpen}"><span class="caret">${rBuilderOpen ? '▾' : '▸'}</span> <h3>Report builder</h3></button>
    <span class="note">${RQ.dims.length} grouping${RQ.dims.length === 1 ? '' : 's'} · ${RQ.metrics.length} metric${RQ.metrics.length === 1 ? '' : 's'} · ${RQ.filters.length + RQ.mfilters.length} filter${RQ.filters.length + RQ.mfilters.length === 1 ? '' : 's'}</span>
    <span class="sp"></span><button class="btn small" data-ra="toggle">${rBuilderOpen ? 'Hide options' : 'Customize'}</button><button class="btn small" data-ra="reset">↺ Reset</button><button class="btn primary" data-ra="apply">${ic('refresh', 'sm')} Apply report</button></div>
  <div class="builder-body ${rBuilderOpen ? '' : 'hidden'}">
    <div class="bsec"><div class="sec-h">1 · Period</div>
      <div class="seg wrapseg">${R_PRESETS.map(([k, l]) => `<button class="${RQ.preset === k ? 'on' : ''}" data-rpreset="${k}">${esc(l)}</button>`).join('')}</div>
      ${RQ.preset === 'CUSTOM' ? `<div class="date-custom" style="margin-top:8px"><input type="date" id="rStart" value="${esc(RQ.start)}"><span class="muted">to</span><input type="date" id="rEnd" value="${esc(RQ.end)}"></div>` : ''}</div>
    <div class="bsec"><div class="sec-h">2 · Group by <span class="muted-s">(order of selection = column order; none = one total row)</span></div>
      ${RQ.dims.length ? `<div class="order">${RQ.dims.map((d, i) => `<span class="ochip">${i + 1}. ${esc(dimLabel(d))}<button data-rd="${esc(d)}" aria-label="Remove">✕</button></span>`).join('<span class="arrow">→</span>')}</div>` : ''}
      <input class="mini-search" placeholder="Search dimensions…" data-rsearch="dims">
      <div class="pickgrid" id="rDimGrid">${Object.entries(dimGroups).map(([g, l]) => `<div class="pg-group">${esc(g)}</div>${l.map((d) => `<button class="pickchip ${RQ.dims.includes(d.id) ? 'on' : ''}" data-rd="${esc(d.id)}" data-text="${esc(d.label.toLowerCase())}">${esc(d.label)}</button>`).join('')}`).join('')}</div></div>
    <div class="bsec"><div class="sec-h">3 · Metrics <button class="btn small" data-ra="allm">All</button> <button class="btn small" data-ra="nonem">None</button></div>
      <input class="mini-search" placeholder="Search metrics…" data-rsearch="metrics">
      <div class="pickgrid" id="rMetGrid">${Object.entries(metGroups).map(([g, l]) => `<div class="pg-group">${esc(g)}</div>${l.map((m) => `<button class="pickchip ${RQ.metrics.includes(m.id) ? 'on' : ''}" data-rm="${esc(m.id)}" data-text="${esc(m.label.toLowerCase())}" title="${esc(HELP[m.id] || '')}">${esc(m.label)}</button>`).join('')}`).join('')}</div></div>
    <div class="bsec"><div class="sec-h">4 · Filters</div>
      <div class="seg" style="margin-bottom:8px"><button data-rfb="dim" class="${rFb === 'dim' ? 'on' : ''}">Dimension</button><button data-rfb="metric" class="${rFb === 'metric' ? 'on' : ''}">Metric value</button></div>
      <div class="frow">${rFb === 'dim' ? sel('rfField', me.dimensions.map((d) => [d.id, d.label])) + sel('rfOp', OPS) + '<input id="rfVal" list="valuesList" placeholder="Value">'
        : sel('rfField', me.metrics.map((m) => [m.id, m.label])) + sel('rfOp', MOPS) + '<input id="rfVal" type="number" step="any" placeholder="Number">'}
        <button class="btn" data-ra="addf">${ic('plus', 'sm')} Add</button></div>
      <div class="chips" style="margin:10px 0 0">${chips.join('') || '<span class="note">No filters. The report covers everything you can access.</span>'}</div></div>
    <div class="bsec savedrow"><div class="sec-h">Saved reports</div>
      <div class="chips">${saved.map((x, i) => `<span class="fchip" ><button class="linkish" data-rsv="${i}">${esc(x.name)}</button><button data-rsvdel="${i}" aria-label="Delete saved report">✕</button></span>`).join('') || '<span class="note">None yet.</span>'}</div>
      <div class="frow" style="max-width:420px;margin-top:8px"><input id="rSaveName" placeholder="Name this report…"><button class="btn" data-ra="save">${ic('bookmark', 'sm')} Save</button></div></div>
  </div>`;
  if (rBuilderOpen && rFb === 'dim') rLoadValues();
}
async function rLoadValues() {
  const f = $('#rfField'); if (!f) return; const dim = f.value, dl = $('#valuesList'); dl.innerHTML = '';
  try { const j = await api('/values?dimension=' + encodeURIComponent(dim)); if ($('#rfField') && $('#rfField').value === dim) dl.innerHTML = j.values.map((x) => `<option value="${esc(x)}">`).join(''); } catch { /* optional */ }
}

/* ---------- run ---------- */
const rBody = (extra = {}) => ({ metrics: RQ.metrics, dimensions: RQ.dims, limit: 10000, dateRange: { preset: RQ.preset, start: RQ.start, end: RQ.end }, filters: RQ.filters, metricFilters: RQ.mfilters, ...extra });
async function rRun(keepSort) {
  if (!RQ.metrics.length) { toast('Pick at least one metric'); return; }
  if (RQ.preset === 'CUSTOM' && (!RQ.start || !RQ.end)) { toast('Choose a start and end date'); return; }
  const tok = ++rToken; rLoading = true; rPage = 0; rSearch = ''; if (!keepSort) rSort = null;
  $('#rOut').innerHTML = '<div class="sumrow"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div><div class="skeleton" style="height:320px"></div>';
  try {
    const res = await api('/report', { method: 'POST', body: rBody() }); if (tok !== rToken) return; RR = res; RP = null;
    if (RR.totals && !RQ.mfilters.length) {
      const d = (s) => new Date(s + 'T00:00:00Z'), iso = (x) => x.toISOString().slice(0, 10);
      const len = RR.range.days != null ? RR.range.days : Math.round((d(RR.range.end) - d(RR.range.start)) / 864e5) + 1;
      const pe = new Date(d(RR.range.start) - 864e5), ps = new Date(pe - (len - 1) * 864e5);
      try { RP = (await api('/report', { method: 'POST', body: rBody({ dimensions: [], limit: 1, dateRange: { preset: 'CUSTOM', start: iso(ps), end: iso(pe) } }) })).totals; } catch { RP = null; }
    }
    if (tok !== rToken) return;
    if (!rChartMetric || !RQ.metrics.includes(rChartMetric)) rChartMetric = RQ.metrics[0];
    if (!rSort) { const tc = RR.columns.find((c) => c.type === 'dimension' && ['DATE', 'WEEK', 'MONTH'].includes(c.id)); rSort = tc ? { id: tc.id, dir: -1 } : { id: RQ.metrics[0], dir: -1 }; }
    rUpdated = new Date(); rSub(); rRender();
  } catch (err) { $('#rOut').innerHTML = `<div class="errbox">${esc(err.message)} <button class="btn small" style="margin-left:10px" data-ra="apply">Retry</button></div>`; }
  rLoading = false;
}
function rSub() {
  const nf = RQ.filters.length + RQ.mfilters.length;
  $('#rSub').textContent = `${prettyRange(RR.range.start, RR.range.end)} · ${RQ.dims.length ? 'grouped by ' + RQ.dims.map((d) => dimLabel(d).toLowerCase()).join(' › ') : 'total only'}` + (nf ? ` · ${nf} filter${nf > 1 ? 's' : ''}` : '');
}

/* ---------- output ---------- */
function rRender() {
  const r = RR, cur = r.currency, metrics = r.columns.filter((c) => c.type === 'metric');
  if (!r.rows.length) {
    $('#rOut').innerHTML = `<div class="card empty-state">${ic('search')}<h3>No data for this report</h3><p>Nothing matched this period and these filters. Try a wider period or remove a filter.</p>
      <div class="head-actions" style="justify-content:center"><button class="btn primary" data-rpreset="LAST_90_DAYS">Show last 90 days</button>${RQ.filters.length + RQ.mfilters.length ? '<button class="btn" data-ra="clearf">Clear filters</button>' : ''}</div></div>`;
    return;
  }
  const cards = (r.totals ? metrics.slice(0, 4) : []).map((c, i) => {
    let dl = ''; if (RP && RP[c.id] != null) { const p = RP[c.id], cu = r.totals[c.id], pc = p ? ((cu - p) / p) * 100 : null; dl = pc == null ? '' : `<span class="delta ${Math.abs(pc) < 0.05 ? 'flat' : pc > 0 ? 'up' : 'down'}">${pc > 0 ? '▲' : pc < 0 ? '▼' : ''} ${Math.abs(pc).toFixed(1)}%</span>`; }
    return `<div class="sumcard" style="--kc:var(${KC[i % 6]})"><span class="badge-ic">${ic(metricIcon(c.id))}</span><div class="sc-body"><div class="sc-l">Total ${esc(c.label.toLowerCase())}${helpTip(c.id)}</div><div class="sc-v"><span data-raw="${r.totals[c.id]}" data-format="${c.format || ''}" data-cur="${esc(cur)}">${esc(fmt(r.totals[c.id], c, cur))}</span> ${dl}</div></div></div>`;
  }).join('');
  const rowsCard = `<div class="sumcard" style="--kc:var(--c5)"><span class="badge-ic">${ic('layers')}</span><div class="sc-body"><div class="sc-l">Rows in report</div><div class="sc-v">${r.rows.length.toLocaleString()}</div></div></div>`;
  const live = `<div class="livepill"><span class="dot"></span>${me.mode === 'live' ? 'Live' : 'Demo'} data${rUpdated ? ' · updated ' + rUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</div>`;
  $('#rOut').innerHTML = `
  <div class="sumrow">${cards}${rowsCard}</div>${live}
  <div class="card mb"><div class="card-head"><h3>${esc(rChartTitle())}</h3><span class="sp"></span>
    <label class="note">Metric <select id="rChartMetric" class="inline-sel">${metrics.map((c) => `<option value="${c.id}" ${c.id === rChartMetric ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label></div>
    <div class="chart-wrap" style="height:280px"><canvas id="rChart"></canvas></div></div>
  <div class="card"><div class="card-head"><h3>Detailed data</h3><span class="sp"></span>
    <div class="searchbox">${ic('search', 'sm')}<input id="rTSearch" placeholder="Search rows…"></div>
    <div class="seg" role="group" aria-label="Table density"><button data-rdense="compact" class="${rDense === 'compact' ? 'on' : ''}">Compact</button><button data-rdense="comfortable" class="${rDense === 'comfortable' ? 'on' : ''}">Comfortable</button></div>
    <label class="note">Rows <select id="rSize" class="inline-sel">${[25, 50, 100, 250].map((n) => `<option ${n === rSize ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
    <div class="tbl"><table id="rTbl"></table></div><div class="pager" id="rPager"></div></div>`;
  $('#rTSearch').oninput = (e) => { rSearch = e.target.value.toLowerCase(); rPage = 0; rTable(); };
  $('#rSize').onchange = (e) => { rSize = +e.target.value; rPage = 0; rTable(); };
  $('#rChartMetric').onchange = (e) => { rChartMetric = e.target.value; rDrawChart(); };
  rDrawChart(); rTable(); countUps($('#rOut'));
}
function rChartTitle() {
  const d = RR.columns.filter((c) => c.type === 'dimension'); if (!d.length) return 'Overview';
  return ['DATE', 'WEEK', 'MONTH'].includes(d[0].id) && d.length === 1 ? 'Trend over time' : 'Top 15 by ' + d.map((x) => x.label.toLowerCase()).join(' › ');
}
function rDrawChart() {
  const r = RR, cv = $('#rChart'); if (!r || !cv) return;
  const col = r.columns.find((c) => c.id === rChartMetric) || r.columns.find((c) => c.type === 'metric'), dims = r.columns.filter((c) => c.type === 'dimension');
  const time = dims.length === 1 && ['DATE', 'WEEK', 'MONTH'].includes(dims[0].id);
  let rows = r.rows.slice(); rows = time ? rows.sort((a, b) => (a[dims[0].id] > b[dims[0].id] ? 1 : -1)) : rows.sort((a, b) => b[col.id] - a[col.id]).slice(0, 15);
  const cs = getComputedStyle(document.documentElement), accent = cs.getPropertyValue('--accent').trim(), grid = cs.getPropertyValue('--grid').trim(), ink = cs.getPropertyValue('--muted').trim();
  if (rChart) rChart.destroy();
  rChart = new Chart(cv, { type: time ? 'line' : 'bar', data: { labels: rows.map((x) => (dims.length ? dims.map((d) => x[d.id]).join(' · ') : 'Total')), datasets: [{ label: col.label, data: rows.map((x) => x[col.id]),
    borderColor: accent, backgroundColor: time ? accent + '22' : accent, borderWidth: 2, tension: 0.3, pointRadius: rows.length > 45 ? 0 : 2.5, fill: time, borderRadius: 4, maxBarThickness: 36 }] },
  options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { padding: 10, cornerRadius: 6, callbacks: { label: (c) => ` ${col.label}: ${fmt(c.parsed.y, col, r.currency)}` } } },
    scales: { y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: ink, callback: (v) => fmt(v, col, r.currency, true) } }, x: { grid: { display: false }, ticks: { color: ink, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } } } } });
}
function rRows() {
  let rows = RR.rows.slice(); const dims = RR.columns.filter((c) => c.type === 'dimension');
  if (rSearch) rows = rows.filter((r) => dims.some((d) => String(r[d.id]).toLowerCase().includes(rSearch)));
  if (rSort) rows.sort((a, b) => (a[rSort.id] > b[rSort.id] ? 1 : a[rSort.id] < b[rSort.id] ? -1 : 0) * rSort.dir);
  return rows;
}
function rTable() {
  const r = RR, t = $('#rTbl'); if (!t) return; const all = rRows(), pages = Math.max(1, Math.ceil(all.length / rSize)); rPage = Math.min(rPage, pages - 1);
  const rows = all.slice(rPage * rSize, rPage * rSize + rSize), metricCols = r.columns.filter((c) => c.type === 'metric');
  const barCol = (rSort && metricCols.find((c) => c.id === rSort.id)) || metricCols[0], max = Math.max(...all.map((x) => x[barCol.id] || 0), 0) || 1;
  t.className = 'dense-' + rDense;
  t.innerHTML = `<thead><tr><th class="rownum">#</th>${r.columns.map((c) => `<th data-rsort="${c.id}" class="${c.type === 'metric' ? 'num' : ''} ${rSort && rSort.id === c.id ? 'sorted' : ''}">${esc(c.label)}<span class="sortic">${rSort && rSort.id === c.id ? (rSort.dir > 0 ? '↑' : '↓') : '↕'}</span></th>`).join('')}</tr></thead>
  <tbody>${rows.map((row, i) => `<tr><td class="rownum">${rPage * rSize + i + 1}</td>${r.columns.map((c) => (c.type === 'metric'
    ? `<td class="num ${c.id === barCol.id ? 'bar' : ''}" ${c.id === barCol.id ? `style="--w:${Math.max(0, (row[c.id] / max) * 100).toFixed(1)}%"` : ''}>${esc(fmt(row[c.id], c, r.currency))}</td>` : `<td>${esc(row[c.id])}</td>`)).join('')}</tr>`).join('')
    || `<tr><td colspan="${r.columns.length + 1}" class="empty">No rows match your search.</td></tr>`}</tbody>
  ${r.totals ? `<tfoot><tr><td class="rownum"></td>${r.columns.map((c, i) => `<td class="${c.type === 'metric' ? 'num' : ''}">${c.type === 'metric' ? esc(fmt(r.totals[c.id], c, r.currency)) : i === 0 ? 'Total' : ''}</td>`).join('')}</tr></tfoot>` : ''}`;
  const from = all.length ? rPage * rSize + 1 : 0, to = Math.min(all.length, (rPage + 1) * rSize);
  $('#rPager').innerHTML = `<span>${from.toLocaleString()}–${to.toLocaleString()} of ${all.length.toLocaleString()} rows</span><span class="sp"></span>${pages > 1 ? `<button class="btn small" data-rpg="-1" ${rPage === 0 ? 'disabled' : ''}>Prev</button><span>${rPage + 1} / ${pages}</span><button class="btn small" data-rpg="1" ${rPage >= pages - 1 ? 'disabled' : ''}>Next</button>` : ''}`;
}

/* ---------- export / share ---------- */
function rFile(ext, mime, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = `adsense_report_${RR.range.start}_${RR.range.end}.${ext}`; a.click(); URL.revokeObjectURL(a.href);
}
function rExport(kind) {
  if (!RR) return toast('Run a report first'); const r = RR, rows = rRows();
  if (kind === 'csv') {
    const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    rFile('csv', 'text/csv', [r.columns.map((c) => cell(c.label)).join(',')].concat(rows.map((row) => r.columns.map((c) => cell(row[c.id])).join(','))).join('\n'));
  } else {
    const td = (v) => `<td>${esc(v)}</td>`;
    rFile('xls', 'application/vnd.ms-excel', `<html><head><meta charset="utf-8"></head><body><table border="1"><tr>${r.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>${rows.map((row) => `<tr>${r.columns.map((c) => td(row[c.id])).join('')}</tr>`).join('')}</table></body></html>`);
  }
}
async function rCopyLink() {
  const url = location.origin + location.pathname + '#r=' + btoa(encodeURIComponent(JSON.stringify(rSnap())));
  try { await navigator.clipboard.writeText(url); toast('Link copied. It opens this exact report'); } catch { history.replaceState(null, '', '#r=' + url.split('#r=')[1]); toast('Link is in the address bar. Copy it from there'); }
}

/* ---------- events (scoped to the Reports page) ---------- */
document.addEventListener('click', (e) => {
  const v = e.target.closest('#view-reports'); if (!v) return; const t = e.target, el = (s) => t.closest(s);
  const q1 = el('[data-rquick]'); if (q1) return rApplyQuick(q1.dataset.rquick);
  const pr = el('[data-rpreset]'); if (pr) { RQ.preset = pr.dataset.rpreset; rQuick = ''; rBuilder(); rQuickDraw(); if (RQ.preset !== 'CUSTOM') rRun(true); return; }
  const rd = el('[data-rd]'); if (rd) { const id = rd.dataset.rd; RQ.dims = RQ.dims.includes(id) ? RQ.dims.filter((x) => x !== id) : [...RQ.dims, id]; rQuick = ''; rBuilder(); return rQuickDraw(); }
  const rm = el('[data-rm]'); if (rm) { const id = rm.dataset.rm; RQ.metrics = RQ.metrics.includes(id) ? RQ.metrics.filter((x) => x !== id) : [...RQ.metrics, id]; rQuick = ''; rBuilder(); return rQuickDraw(); }
  const fb = el('[data-rfb]'); if (fb) { rFb = fb.dataset.rfb; return rBuilder(); }
  const sv = el('[data-rsvdel]'); if (sv) { const l = rSaved(); l.splice(+sv.dataset.rsvdel, 1); store.set(rSavedKey(), JSON.stringify(l)); return rBuilder(); }
  const ld = el('[data-rsv]'); if (ld) { Object.assign(RQ, rSnap(), JSON.parse(JSON.stringify(rSaved()[+ld.dataset.rsv].q))); rQuick = ''; rBuilder(); rQuickDraw(); return rRun(); }
  if (t.dataset.rdel !== undefined) { RQ.filters.splice(+t.dataset.rdel, 1); return rBuilder(); }
  if (t.dataset.rdelm !== undefined) { RQ.mfilters.splice(+t.dataset.rdelm, 1); return rBuilder(); }
  const so = el('[data-rsort]'); if (so) { rSort = { id: so.dataset.rsort, dir: rSort && rSort.id === so.dataset.rsort ? -rSort.dir : -1 }; return rTable(); }
  const pg = el('[data-rpg]'); if (pg) { rPage += +pg.dataset.rpg; return rTable(); }
  const dn = el('[data-rdense]'); if (dn) { rDense = dn.dataset.rdense; $$('[data-rdense]').forEach((b) => b.classList.toggle('on', b === dn)); return rTable(); }
  const a = (el('[data-ra]') || {}).dataset; if (!a) return;
  switch (a.ra) {
    case 'apply': rBuilderOpen = false; rBuilder(); return rRun();
    case 'toggle': rBuilderOpen = !rBuilderOpen; return rBuilder();
    case 'reset': rDefaults(); rSort = null; rBuilder(); rQuickDraw(); return rRun();
    case 'allm': RQ.metrics = me.metrics.map((m) => m.id); rBuilder(); return;
    case 'nonem': RQ.metrics = []; rBuilder(); return;
    case 'clearf': RQ.filters = []; RQ.mfilters = []; rBuilder(); return rRun(true);
    case 'addf': {
      const val = $('#rfVal').value.trim(), f = $('#rfField').value, o = $('#rfOp').value; if (val === '') return toast('Type a value for the filter');
      if (rFb === 'dim') RQ.filters.push({ dimension: f, operator: o, value: val }); else RQ.mfilters.push({ metric: f, operator: o, value: val });
      rQuick = ''; rBuilder(); rQuickDraw(); return;
    }
    case 'save': { const n = $('#rSaveName').value.trim(); if (!n) return toast('Give the report a name'); const l = rSaved(); l.push({ name: n, q: rSnap() }); store.set(rSavedKey(), JSON.stringify(l)); rBuilder(); return toast('Report saved'); }
    case 'csv': return rExport('csv');
    case 'xls': return rExport('xls');
    case 'link': return rCopyLink();
  }
});
document.addEventListener('change', (e) => {
  if (!e.target.closest('#view-reports')) return; const t = e.target;
  if (t.id === 'rStart') RQ.start = t.value; if (t.id === 'rEnd') RQ.end = t.value;
  if ((t.id === 'rStart' || t.id === 'rEnd') && RQ.start && RQ.end) { rQuick = ''; rRun(true); }
  if (t.id === 'rfField' && rFb === 'dim') rLoadValues();
});
document.addEventListener('input', (e) => {
  const s = e.target.dataset && e.target.dataset.rsearch; if (!s) return; const v = e.target.value.toLowerCase();
  $$((s === 'dims' ? '#rDimGrid' : '#rMetGrid') + ' .pickchip').forEach((o) => o.classList.toggle('hidden', !o.dataset.text.includes(v)));
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'rfVal') { e.preventDefault(); const b = document.querySelector('[data-ra=addf]'); if (b) b.click(); } });
