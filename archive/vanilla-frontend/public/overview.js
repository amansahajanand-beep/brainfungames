/* Overview page: an at-a-glance dashboard (headline numbers, trend, device split, top sites / countries / ad units).
   Detailed slicing lives on the Reports page. Loaded after app.js; reuses its helpers. Every number comes from /api/report,
   so each user only sees what their permissions allow. */
const OV = { preset: 'LAST_30_DAYS', start: '', end: '' };
let ovReady = false, ovData = null, ovTrend = null, ovDev = null, ovMetric = null, ovToken = 0;

const OV_KPIS = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'PAGE_VIEWS_RPM'];
const ovDimOk = (d) => rHaveD(d === '@SCOPE' ? me.scopeDimension : d);
const ovPrimary = () => (rHaveM('ESTIMATED_EARNINGS') ? 'ESTIMATED_EARNINGS' : me.metrics[0].id);
const ovKpiIds = () => { const l = OV_KPIS.filter(rHaveM); return l.length ? l : me.metrics.slice(0, 4).map((m) => m.id); };
const ovCol = (id) => me.metrics.find((m) => m.id === id) || { id, label: id, format: 'number' };
function resetOverview() { ovReady = false; ovData = null; }

function renderOverview() {
  const v = $('#view-dashboard');
  if (!me.metrics.length) { v.innerHTML = '<div class="card empty">No metrics have been enabled for your account yet. Ask an admin to grant access.</div>'; return; }
  if (ovReady) return; ovReady = true;
  v.innerHTML = `
  <div class="page-head">
    <div><h1 class="page-title">Welcome back, ${esc(me.user.name.split(' ')[0])}</h1><div class="page-sub" id="ovSub">Here is how your ads are performing.</div></div>
    <div class="head-actions">
      <div class="seg" id="ovPresets">${PRESETS.map(([k, l]) => `<button data-ovp="${k}">${l}</button>`).join('')}</div>
      <div class="date-custom hidden" id="ovCustom"><input type="date" id="ovStart"><span class="muted">to</span><input type="date" id="ovEnd"><button class="btn small primary" data-ova="load">Apply</button></div>
      <button class="icon-btn" title="Refresh" data-ova="load">${ic('refresh')}</button>
      <button class="btn primary" data-ova="reports">${ic('file', 'sm')} Detailed reports</button>
    </div>
  </div>
  <div id="ovOut"></div>`;
  ovSync(); ovLoad();
}
function ovSync() {
  $$('#ovPresets button').forEach((b) => b.classList.toggle('on', b.dataset.ovp === OV.preset));
  $('#ovCustom').classList.toggle('hidden', OV.preset !== 'CUSTOM'); $('#ovStart').value = OV.start; $('#ovEnd').value = OV.end;
}
const ovPost = (dims, mets, limit, range) => api('/report', { method: 'POST', body: { metrics: mets, dimensions: dims, limit, filters: [], metricFilters: [], dateRange: range || { preset: OV.preset, start: OV.start, end: OV.end } } });

async function ovLoad() {
  if (OV.preset === 'CUSTOM' && (!OV.start || !OV.end)) return toast('Choose a start and end date');
  const tok = ++ovToken, kp = ovKpiIds(), pm = ovPrimary();
  $('#ovOut').innerHTML = `<div class="kpis">${'<div class="skeleton"></div>'.repeat(4)}</div><div class="ovgrid"><div class="skeleton" style="height:300px"></div><div class="skeleton" style="height:300px"></div></div>`;
  const wants = [['trend', ['DATE'], kp, 1000], ['site', ['@SCOPE'], [pm], 500], ['country', ['COUNTRY_NAME'], [pm], 500], ['device', ['PLATFORM_TYPE_NAME'], [pm], 50], ['unit', ['AD_UNIT_NAME'], [pm], 500]]
    .filter((w) => w[1].every(ovDimOk));
  try {
    const totals = await ovPost([], kp, 1);
    const [pe, ps] = (() => { const d = (s) => new Date(s + 'T00:00:00Z'), len = totals.range.days != null ? totals.range.days : Math.round((d(totals.range.end) - d(totals.range.start)) / 864e5) + 1, e = new Date(d(totals.range.start) - 864e5); return [e, new Date(e - (len - 1) * 864e5)]; })();
    const iso = (x) => x.toISOString().slice(0, 10);
    const jobs = [ovPost([], kp, 1, { preset: 'CUSTOM', start: iso(ps), end: iso(pe) })].concat(wants.map((w) => ovPost(rDimIds(w[1]), w[2], w[3])));
    const res = await Promise.allSettled(jobs);
    if (tok !== ovToken) return;
    ovData = { totals, prev: res[0].status === 'fulfilled' ? res[0].value.totals : null, kp, pm, w: {} };
    wants.forEach((w, i) => { if (res[i + 1].status === 'fulfilled') ovData.w[w[0]] = res[i + 1].value; });
    if (!ovMetric || !kp.includes(ovMetric)) ovMetric = kp[0];
    ovRender();
  } catch (err) { if (tok === ovToken) $('#ovOut').innerHTML = `<div class="errbox">${esc(err.message)} <button class="btn small" style="margin-left:10px" data-ova="load">Retry</button></div>`; }
}

const ovDelta = (cu, p) => { if (p == null || !p) return ''; const pc = ((cu - p) / p) * 100; return `<span class="delta ${Math.abs(pc) < 0.05 ? 'flat' : pc > 0 ? 'up' : 'down'}">${pc > 0 ? '▲' : pc < 0 ? '▼' : ''} ${Math.abs(pc).toFixed(1)}%</span>`; };
function ovRank(key, title, goId) {
  const r = ovData.w[key]; if (!r) return '';
  const dimCol = r.columns.find((c) => c.type === 'dimension'), col = ovCol(ovData.pm), tot = r.rows.reduce((s, x) => s + (x[col.id] || 0), 0) || 1;
  const rows = r.rows.slice().sort((a, b) => b[col.id] - a[col.id]).slice(0, 6), max = rows.length ? rows[0][col.id] || 1 : 1;
  return `<div class="card rank"><div class="card-head"><h3>${esc(title)}</h3><span class="sp"></span><button class="linkish-btn" data-ovgo="${goId}">Full report →</button></div>
    ${rows.length ? rows.map((x, i) => `<div class="rk"><div class="rk-top"><span class="rk-n">${i + 1}</span><span class="rk-name" title="${esc(x[dimCol.id])}">${esc(x[dimCol.id])}</span><span class="rk-v">${esc(fmt(x[col.id], col, r.currency))}</span><span class="rk-p">${((x[col.id] / tot) * 100).toFixed(0)}%</span></div>
      <div class="rk-bar"><i style="width:${Math.max(2, (x[col.id] / max) * 100).toFixed(1)}%;background:var(--accent);opacity:${(1 - i * 0.13).toFixed(2)}"></i></div></div>`).join('') : '<div class="note" style="padding:12px 0">No data in this period.</div>'}</div>`;
}
function ovRender() {
  const d = ovData, tr = d.w.trend, cur = d.totals.currency, tot = d.totals.totals, pm = ovCol(d.pm);
  const nonzero = d.kp.some((id) => tot && tot[id]);
  $('#ovSub').textContent = `${prettyRange(d.totals.range.start, d.totals.range.end)} · compared with the previous ${d.totals.range.days || ''} ${d.totals.range.days === 1 ? 'day' : 'days'}`.replace('  ', ' ');
  if (!nonzero) {
    $('#ovOut').innerHTML = `<div class="card empty-state">${ic('search')}<h3>No data for this period</h3><p>Nothing was recorded for the selected dates. Try a longer period.</p><button class="btn primary" data-ovp="LAST_90_DAYS">Show last 90 days</button></div>`;
    return;
  }
  const trows = tr ? tr.rows.slice().sort((a, b) => (a.DATE > b.DATE ? 1 : -1)) : null;
  const kpis = d.kp.map((id) => { const c = ovCol(id), color = 'var(--accent)';
    return `<div class="card kpi"><div class="kpi-top"><div class="badge-ic">${ic(metricIcon(id))}</div>${d.prev ? ovDelta(tot[id], d.prev[id]) : ''}</div>
      <div class="l">${esc(c.label)}${helpTip(id)}</div><div class="v" data-raw="${tot[id]}" data-format="${c.format || ''}" data-cur="${esc(cur)}">${esc(fmt(tot[id], c, cur))}</div>${trows ? spark(trows.map((x) => x[id]), color) : ''}</div>`; }).join('');
  // quick insights from the daily trend
  let insights = '';
  if (trows && trows.length > 1) {
    const best = trows.reduce((a, b) => (b[pm.id] > a[pm.id] ? b : a)), avg = trows.reduce((s, x) => s + x[pm.id], 0) / trows.length, low = trows.reduce((a, b) => (b[pm.id] < a[pm.id] ? b : a));
    const site = d.w.site && d.w.site.rows.slice().sort((a, b) => b[pm.id] - a[pm.id])[0], stot = d.w.site ? d.w.site.rows.reduce((s, x) => s + x[pm.id], 0) : 0;
    const sdim = d.w.site && d.w.site.columns.find((c) => c.type === 'dimension');
    insights = `<div class="insights">
      <div class="ins"><span>Best day</span><b>${esc(prettyRange(best.DATE, best.DATE))}</b><em>${esc(fmt(best[pm.id], pm, cur))}</em></div>
      <div class="ins"><span>Daily average</span><b>${esc(fmt(avg, pm, cur))}</b><em>${esc(pm.label.toLowerCase())}</em></div>
      <div class="ins"><span>Slowest day</span><b>${esc(prettyRange(low.DATE, low.DATE))}</b><em>${esc(fmt(low[pm.id], pm, cur))}</em></div>
      ${site && stot ? `<div class="ins"><span>Top site</span><b>${esc(site[sdim.id])}</b><em>${((site[pm.id] / stot) * 100).toFixed(0)}% of ${esc(pm.label.toLowerCase())}</em></div>` : ''}</div>`;
  }
  const trend = trows ? `<div class="card"><div class="card-head"><h3>Performance trend</h3><span class="sp"></span><div class="metric-pills">${d.kp.map((id) => `<button class="pill ${id === ovMetric ? 'on' : ''}" data-ovm="${id}">${esc(ovCol(id).label)}</button>`).join('')}</div></div><div class="chart-wrap" style="height:280px"><canvas id="ovTrend"></canvas></div></div>` : '';
  const dev = d.w.device ? `<div class="card"><div class="card-head"><h3>Earnings by device</h3><span class="sp"></span><button class="linkish-btn" data-ovgo="device">Full report →</button></div><div class="chart-wrap" style="height:280px"><canvas id="ovDev"></canvas></div></div>` : '';
  $('#ovOut').innerHTML = `<div class="kpis ov-kpis">${kpis}</div>${insights}
    ${trend || dev ? `<div class="ovgrid ${trend && dev ? '' : 'one'}">${trend}${dev}</div>` : ''}
    <div class="ovtop">${ovRank('site', 'Top sites', 'site')}${ovRank('country', 'Top countries', 'country')}${ovRank('unit', 'Top ad units', 'unit')}</div>`;
  ovRedraw(); countUps($('#ovOut'));
}
function ovRedraw() {
  if (!ovData || !$('#view-dashboard') || $('#view-dashboard').classList.contains('hidden')) return;
  const cs = getComputedStyle(document.documentElement), accent = cs.getPropertyValue('--accent').trim(), grid = cs.getPropertyValue('--grid').trim(), ink = cs.getPropertyValue('--muted').trim(), surf = cs.getPropertyValue('--surface').trim();
  const cur = ovData.totals.currency;
  if (ovTrend) { ovTrend.destroy(); ovTrend = null; } if (ovDev) { ovDev.destroy(); ovDev = null; }
  const tr = ovData.w.trend, tc = $('#ovTrend');
  if (tr && tc) {
    const col = ovCol(ovMetric), rows = tr.rows.slice().sort((a, b) => (a.DATE > b.DATE ? 1 : -1));
    ovTrend = new Chart(tc, { type: 'line', data: { labels: rows.map((x) => x.DATE), datasets: [{ label: col.label, data: rows.map((x) => x[col.id]), borderColor: accent, backgroundColor: accent + '22', fill: true, borderWidth: 2, tension: 0.3, pointRadius: rows.length > 45 ? 0 : 2.5, pointHoverRadius: 5 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { padding: 10, cornerRadius: 6, callbacks: { label: (c) => ` ${col.label}: ${fmt(c.parsed.y, col, cur)}` } } },
        scales: { y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: ink, callback: (v) => fmt(v, col, cur, true) } }, x: { grid: { display: false }, ticks: { color: ink, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } } } } });
  }
  const dv = ovData.w.device, dc = $('#ovDev');
  if (dv && dc) {
    const col = ovCol(ovData.pm), dim = dv.columns.find((c) => c.type === 'dimension'), rows = dv.rows.slice().sort((a, b) => b[col.id] - a[col.id]);
    ovDev = new Chart(dc, { type: 'doughnut', data: { labels: rows.map((x) => x[dim.id]), datasets: [{ data: rows.map((x) => x[col.id]), backgroundColor: rows.map((_, i) => cs.getPropertyValue(KC[i % 6]).trim()), borderColor: surf, borderWidth: 3 }] },
      options: { maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'bottom', labels: { color: ink, usePointStyle: true, boxWidth: 8, padding: 14 } }, tooltip: { padding: 10, cornerRadius: 6, callbacks: { label: (c) => ` ${c.label}: ${fmt(c.parsed, col, cur)}` } } } } });
  }
}
function ovGo(id) {
  showTab('reports');
  RQ.preset = OV.preset; RQ.start = OV.start; RQ.end = OV.end;
  if (id) rApplyQuick(id); else { rBuilder(); rRun(true); }
}

document.addEventListener('click', (e) => {
  const v = e.target.closest('#view-dashboard'); if (!v) return; const el = (s) => e.target.closest(s);
  const p = el('[data-ovp]'); if (p) { OV.preset = p.dataset.ovp; ovSync(); if (OV.preset !== 'CUSTOM') ovLoad(); return; }
  const m = el('[data-ovm]'); if (m) { ovMetric = m.dataset.ovm; $$('[data-ovm]').forEach((b) => b.classList.toggle('on', b === m)); return ovRedraw(); }
  const g = el('[data-ovgo]'); if (g) return ovGo(g.dataset.ovgo);
  const a = (el('[data-ova]') || {}).dataset; if (!a) return;
  if (a.ova === 'load') return ovLoad();
  if (a.ova === 'reports') return ovGo('');
});
document.addEventListener('change', (e) => { if (e.target.id === 'ovStart') OV.start = e.target.value; if (e.target.id === 'ovEnd') OV.end = e.target.value; });
