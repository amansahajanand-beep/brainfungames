/* Finance sheet (revenue, expense, GST, net profit, ROAS per app) and the Apps page (mapping table + GST settings). */
const FQ = { preset: 'LAST_30_DAYS', start: '', end: '', group: ['app'] };
let FR = null, fSort = null, fSearch = '', fChart = null, fReady = false, fToken = 0, fOpts = null;
const F_GROUPS = [['app', 'By app'], ['platform', 'By platform'], ['date', 'By day'], ['app,date', 'App × day']];
const F_PRESETS = PRESETS;
const isAdminU = () => me.user.role === 'admin';
function resetFinance() { fReady = false; FR = null; fSort = null; fOpts = null; }
const fSign = (v) => (v == null ? '' : v > 0.005 ? 'pos' : v < -0.005 ? 'neg' : '');

/* ================= Finance page ================= */
function renderFinance() {
  const v = $('#view-finance');
  if (fReady) return; fReady = true;
  v.innerHTML = `
  <div class="page-head">
    <div><h1 class="page-title">Finance</h1><div class="page-sub" id="fSub">Revenue, expense, GST and net profit for every app.</div></div>
    <div class="head-actions">
      <div class="seg" id="fPresets">${F_PRESETS.map(([k, l]) => `<button data-fp="${k}">${l}</button>`).join('')}</div>
      <div class="date-custom hidden" id="fCustom"><input type="date" id="fStart"><span class="muted">to</span><input type="date" id="fEnd"><button class="btn small primary" data-fa="run">Apply</button></div>
      <button class="icon-btn" title="Refresh" data-fa="run">${ic('refresh')}</button>
      ${me.effective.canExport ? `<button class="btn" data-fa="csv">${ic('download', 'sm')} CSV</button>` : ''}
    </div>
  </div>
  <div class="quick-row"><span class="quick-label">View</span><div class="seg" id="fGroups">${F_GROUPS.map(([k, l]) => `<button data-fg="${k}">${l}</button>`).join('')}</div><span class="sp"></span><div id="fGst" class="note"></div></div>
  <div id="fOut"></div>`;
  fSync(); fRun();
}
function fSync() {
  $$('#fPresets button').forEach((b) => b.classList.toggle('on', b.dataset.fp === FQ.preset));
  $$('#fGroups button').forEach((b) => b.classList.toggle('on', b.dataset.fg === FQ.group.join(',')));
  $('#fCustom').classList.toggle('hidden', FQ.preset !== 'CUSTOM'); $('#fStart').value = FQ.start; $('#fEnd').value = FQ.end;
}
async function fRun() {
  if (FQ.preset === 'CUSTOM' && (!FQ.start || !FQ.end)) return toast('Choose a start and end date');
  const tok = ++fToken;
  $('#fOut').innerHTML = `<div class="kpis">${'<div class="skeleton"></div>'.repeat(6)}</div><div class="skeleton" style="height:260px"></div>`;
  try {
    const r = await api('/finance', { method: 'POST', body: { dateRange: { preset: FQ.preset, start: FQ.start, end: FQ.end }, groupBy: FQ.group } });
    if (tok !== fToken) return; FR = r; fSort = null; fSearch = ''; fRender();
  } catch (err) { if (tok === fToken) $('#fOut').innerHTML = `<div class="errbox">${esc(err.message)} <button class="btn small" style="margin-left:10px" data-fa="run">Retry</button></div>`; }
}
const fCol = (id) => FR.columns.find((c) => c.id === id);
function fRender() {
  const r = FR, cur = r.currency, t = r.totals;
  const st = r.settings, gstTxt = st.gstOnExpense || st.gstOnRevenue ? `GST ${st.gstRate}% on ${[st.gstOnExpense && 'expense', st.gstOnRevenue && 'revenue'].filter(Boolean).join(' and ')}` : 'GST not applied';
  $('#fGst').innerHTML = `${esc(gstTxt)}${!st.configured ? ' <span class="tag warn" title="Confirm the rate in Apps → Finance settings">default</span>' : ''}${isAdminU() ? ' · <button class="linkish-btn" data-fa="settings">Change</button>' : ''}`;
  $('#fSub').textContent = `${prettyRange(r.range.start, r.range.end)} · ${r.apps} app${r.apps === 1 ? '' : 's'}`;
  const chips = r.sources.map((s) => `<span class="fsrc ${s.live ? 'live' : ''} ${s.error ? 'err' : ''}" title="${esc(s.error || (s.live ? 'Live data from Google' : 'Demo data: this service is not connected yet'))}"><i></i>${esc(s.label)} · ${s.error ? 'error' : s.live ? 'Live' : 'Demo'}</span>`).join('');
  const warn = r.warnings.map((w) => `<div class="fwarn">${ic('activity', 'sm')}<span>${esc(w)}</span></div>`).join('');
  const un = r.unmapped ? `<div class="fwarn">${ic('layers', 'sm')}<span>Not linked to any app: ${esc(fmt(r.unmapped.admob + r.unmapped.adManager, { format: 'currency' }, cur))} revenue and ${esc(fmt(r.unmapped.spend, { format: 'currency' }, cur))} spend (${esc(r.unmapped.items.slice(0, 4).join(', '))}${r.unmapped.items.length > 4 ? '…' : ''}). <button class="linkish-btn" data-fa="apps">Link them in Apps</button></span></div>` : '';
  if (!r.rows.length) {
    $('#fOut').innerHTML = `<div class="fsrcs">${chips}</div>${warn}<div class="card empty-state">${ic('dollar')}<h3>${r.apps ? 'No data for this period' : 'Set up your apps'}</h3>
      <p>${r.apps ? 'Nothing was recorded for these dates. Try a longer period.' : isAdminU() ? 'Link each app to its AdMob app, Ad Manager units, Google Ads campaigns and Firebase property to see revenue, expense and profit side by side.' : 'No apps have been shared with you yet. Ask an admin.'}</p>
      ${isAdminU() && !r.apps ? '<button class="btn primary" data-fa="apps">Open Apps</button>' : ''}</div>`;
    return;
  }
  const money = (id) => esc(fmt(t[id], fCol(id) || { format: 'currency' }, cur));
  const card = (label, val, sub, cls = '') => `<div class="card kpi"><div class="l">${label}</div><div class="v ${cls}">${val}</div><div class="fsub">${sub}</div></div>`;
  const kp = [
    card('Total revenue', money('REVENUE'), `AdMob ${money('ADMOB_REVENUE')} · Ad Manager ${money('ADMANAGER_REVENUE')}`),
    card('Expense (ad spend)', money('AD_SPEND'), `${t.PAID_INSTALLS ? Math.round(t.PAID_INSTALLS).toLocaleString() + ' paid installs · CPI ' + money('CPI') : 'Google Ads'}`),
    card('GST', money('GST'), gstTxt.toLowerCase()),
    card('Net profit', money('NET_PROFIT'), `Margin ${esc(fmt(t.MARGIN, { format: 'percent' }, cur))}`, fSign(t.NET_PROFIT)),
    card('ROAS', esc(fmt(t.ROAS, { format: 'ratio' }, cur)), `After GST ${esc(fmt(t.ROAS_NET, { format: 'ratio' }, cur))}`, t.ROAS_NET >= 1 ? 'pos' : 'neg'),
    card('Installs (Firebase)', esc(fmt(t.INSTALLS, { format: 'int' }, cur)), `${esc(fmt(t.DAU, { format: 'int' }, cur))} avg daily users`),
  ].join('');
  $('#fOut').innerHTML = `<div class="fsrcs">${chips}</div>${warn}${un}<div class="kpis fkpis">${kp}</div>
  <div class="card mb"><div class="card-head"><h3 id="fChartTitle"></h3><span class="sp"></span><span class="note">Green = profit, red = loss</span></div><div class="chart-wrap" style="height:270px"><canvas id="fCanvas"></canvas></div></div>
  <div class="card"><div class="card-head"><h3>Combined sheet</h3><span class="sp"></span><div class="searchbox">${ic('search', 'sm')}<input id="fSearch" placeholder="Search…"></div></div><div class="tbl ftbl"><table id="fTbl"></table></div><div class="pager" id="fPager"></div></div>`;
  $('#fSearch').oninput = (e) => { fSearch = e.target.value.toLowerCase(); fTable(); };
  fChartDraw(); fTable(); countUps($('#fOut'));
}
function fChartDraw() {
  const r = FR, cv = $('#fCanvas'); if (!cv) return; if (fChart) { fChart.destroy(); fChart = null; }
  const cs = getComputedStyle(document.documentElement), good = cs.getPropertyValue('--success').trim(), bad = cs.getPropertyValue('--danger').trim(), acc = cs.getPropertyValue('--accent').trim(), ink = cs.getPropertyValue('--muted').trim(), grid = cs.getPropertyValue('--grid').trim();
  const dims = r.columns.filter((c) => c.type === 'dimension'), cur = r.currency, money = (v) => fmt(v, { format: 'currency' }, cur, true);
  const timeOnly = dims.length === 1 && dims[0].id === 'DATE';
  const opts = (stack) => ({ maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: timeOnly, labels: { color: ink, usePointStyle: true, boxWidth: 8 } }, tooltip: { padding: 10, cornerRadius: 6, callbacks: { label: (c) => ` ${c.dataset.label}: ${fmt(c.parsed.y, { format: 'currency' }, cur)}` } } },
    scales: { y: { grid: { color: grid }, border: { display: false }, ticks: { color: ink, callback: (v) => money(v) } }, x: { stacked: stack, grid: { display: false }, ticks: { color: ink, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } } } });
  if (timeOnly) {
    const rows = r.rows.slice().sort((a, b) => (a.DATE > b.DATE ? 1 : -1)); $('#fChartTitle').textContent = 'Revenue, cost and profit per day';
    const ds = (label, key, color, fill) => ({ label, data: rows.map((x) => x[key]), borderColor: color, backgroundColor: color + '22', fill, borderWidth: 2, tension: 0.3, pointRadius: 0, pointHoverRadius: 4 });
    fChart = new Chart(cv, { type: 'line', data: { labels: rows.map((x) => x.DATE), datasets: [ds('Revenue', 'REVENUE', acc, true), ds('Total cost', 'TOTAL_COST', ink, false), ds('Net profit', 'NET_PROFIT', good, false)] }, options: opts(false) });
  } else {
    const rows = r.rows.slice(0, 20); $('#fChartTitle').textContent = 'Net profit by ' + dims.map((d) => d.label.toLowerCase()).join(' × ');
    fChart = new Chart(cv, { type: 'bar', data: { labels: rows.map((x) => dims.map((d) => x[d.id]).join(' · ')), datasets: [{ label: 'Net profit', data: rows.map((x) => x.NET_PROFIT), backgroundColor: rows.map((x) => (x.NET_PROFIT >= 0 ? good : bad)), borderRadius: 5, maxBarThickness: 44 }] }, options: opts(false) });
  }
}
function fRows() {
  let rows = FR.rows.slice(); const dims = FR.columns.filter((c) => c.type === 'dimension');
  if (fSearch) rows = rows.filter((x) => dims.some((d) => String(x[d.id]).toLowerCase().includes(fSearch)));
  if (fSort) rows.sort((a, b) => ((a[fSort.id] ?? -Infinity) > (b[fSort.id] ?? -Infinity) ? 1 : (a[fSort.id] ?? -Infinity) < (b[fSort.id] ?? -Infinity) ? -1 : 0) * fSort.dir);
  return rows;
}
function fTable() {
  const r = FR, t = $('#fTbl'); if (!t) return; const rows = fRows(), cur = r.currency;
  const cell = (c, x) => { const v = x[c.id]; if (c.type === 'dimension') return `<td class="fdim">${esc(v)}</td>`;
    const cls = ['NET_PROFIT', 'MARGIN'].includes(c.id) ? fSign(v) : c.id === 'ROAS_NET' ? (v == null ? '' : v >= 1 ? 'pos' : 'neg') : '';
    return `<td class="num ${cls} ${['REVENUE', 'NET_PROFIT'].includes(c.id) ? 'strong' : ''}">${esc(fmt(v, c, cur))}</td>`; };
  t.innerHTML = `<thead><tr>${r.columns.map((c) => `<th data-fs="${c.id}" class="${c.type === 'metric' ? 'num' : 'fdim'} ${fSort && fSort.id === c.id ? 'sorted' : ''}">${esc(c.label)}<span class="sortic">${fSort && fSort.id === c.id ? (fSort.dir > 0 ? '↑' : '↓') : '↕'}</span></th>`).join('')}</tr></thead>
  <tbody>${rows.map((x) => `<tr>${r.columns.map((c) => cell(c, x)).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}" class="empty">No rows match your search.</td></tr>`}</tbody>
  <tfoot><tr>${r.columns.map((c, i) => (c.type === 'metric' ? cell(c, r.totals) : `<td class="fdim">${i === 0 ? 'Total' : ''}</td>`)).join('')}</tr></tfoot>`;
  $('#fPager').innerHTML = `<span>${rows.length.toLocaleString()} row${rows.length === 1 ? '' : 's'}</span>`;
}
function fCsv() {
  if (!FR) return toast('Nothing to export yet'); const r = FR, rows = fRows();
  const cell = (v) => { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const lines = [r.columns.map((c) => cell(c.label)).join(',')].concat(rows.map((x) => r.columns.map((c) => cell(x[c.id])).join(',')), [r.columns.map((c, i) => cell(c.type === 'metric' ? r.totals[c.id] : i === 0 ? 'Total' : '')).join(',')]);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = `finance_${r.range.start}_${r.range.end}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

/* ================= Apps page (admin): mapping table + GST settings ================= */
async function loadApps() {
  const v = $('#view-apps');
  try {
    const [{ apps, mode }, { settings }] = await Promise.all([api('/apps'), api('/finance/settings')]);
    const list = (a) => (a && a.length ? a.map((x) => `<span class="tag grey">${esc(x)}</span>`).join(' ') : '<span class="muted">–</span>');
    v.innerHTML = `<div class="page-head"><div><h1 class="page-title">Apps</h1><div class="page-sub">Link each app to its revenue, expense and installs, and set the GST used in profit.</div></div>
      <div class="head-actions">${mode === 'demo' && !apps.length ? '<button class="btn" data-aa="demo">Add demo apps</button>' : ''}<button class="btn primary" data-aa="new">${ic('plus', 'sm')} Add app</button></div></div>
    <div class="card mb" id="gstCard"><div class="card-head"><h3>Finance settings</h3>${settings.configured ? '' : '<span class="tag warn">Using the default, please confirm</span>'}</div>
      <div class="gstrow"><label class="fld" style="max-width:160px">GST rate (%)<input id="gstRate" type="number" min="0" max="100" step="0.01" value="${settings.gstRate}"></label>
      <label class="opt"><input type="checkbox" id="gstExp" ${settings.gstOnExpense ? 'checked' : ''}> Add GST on expense (ad spend)</label>
      <label class="opt"><input type="checkbox" id="gstRev" ${settings.gstOnRevenue ? 'checked' : ''}> Deduct GST from revenue</label>
      <button class="btn primary" data-aa="saveGst">Save</button></div>
      <p class="note" style="margin-top:8px">Net profit = revenue − ad spend − GST. ROAS = revenue ÷ ad spend. You can override the rate for a single app below.</p></div>
    <div class="card"><div class="tbl"><table><thead><tr><th>App</th><th>Platform</th><th>AdMob app</th><th>Ad Manager units</th><th>Google Ads campaigns</th><th>Firebase</th><th>GST</th><th></th></tr></thead><tbody>
    ${apps.map((a) => `<tr><td><b>${esc(a.name)}</b></td><td>${esc(a.platform)}</td><td class="muted mono">${esc(a.admobAppId || '–')}</td><td>${list(a.adManagerUnits)}</td><td>${list(a.adsCampaigns)}</td><td class="muted">${esc(a.firebaseProperty || '–')}</td><td>${a.gstRate != null ? a.gstRate + '%' : '<span class="muted">default</span>'}</td>
      <td><button class="btn small" data-aa="edit" data-id="${a.id}">Edit</button> <button class="btn small danger" data-aa="del" data-id="${a.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="8" class="empty">No apps yet. Add your first app, then link its AdMob app, ad units, campaigns and Firebase property.</td></tr>'}
    </tbody></table></div></div>`;
    v._apps = apps;
  } catch (err) { v.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
}
async function appForm(a) {
  try { fOpts = await api('/finance/options'); } catch { fOpts = { admobApps: [], adUnits: [], campaigns: [], properties: [], live: {} }; }
  const o = fOpts, cur = a || { name: '', platform: 'android', admobAppId: '', adManagerUnits: [], adsCampaigns: [], firebaseProperty: '', gstRate: null };
  const chips = (kind, items) => items.slice(0, 14).map((x) => `<button type="button" class="pickchip" data-chip="${kind}" data-v="${esc(x)}">${esc(x)}</button>`).join('') + (items.length > 14 ? `<span class="note">+${items.length - 14} more</span>` : '');
  modal(`<h2>${a ? 'Edit' : 'Add'} app</h2>
  <div class="two"><label class="fld">App name<input id="aName" value="${esc(cur.name)}" placeholder="Pixel Racer"></label>
    <label class="fld">Platform<select id="aPlat">${[['android', 'Android'], ['ios', 'iOS'], ['both', 'Both']].map(([k, l]) => `<option value="${k}" ${cur.platform === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
  <div class="sec-h">Revenue: AdMob</div>
  <label class="fld">AdMob app<input id="aAdmob" list="dlAdmob" value="${esc(cur.admobAppId)}" placeholder="Pick or paste an app ID (ca-app-pub-…~…)"></label>
  <datalist id="dlAdmob">${o.admobApps.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</datalist>
  <div class="sec-h">Revenue: Ad Manager</div>
  <label class="fld">Ad unit names that belong to this app (one per line; matches when the ad unit name contains the text)<textarea id="aUnits" rows="3" placeholder="Pixel Racer">${esc(cur.adManagerUnits.join('\n'))}</textarea></label>
  <div class="chips" style="margin:-4px 0 4px">${chips('aUnits', o.adUnits)}</div><div class="note" id="aUnitsHint"></div>
  <div class="sec-h">Expense: Google Ads</div>
  <label class="fld">Campaigns that promote this app (one per line; a campaign ID, or text contained in the campaign name)<textarea id="aCamps" rows="3" placeholder="| Pixel Racer |">${esc(cur.adsCampaigns.join('\n'))}</textarea></label>
  <div class="chips" style="margin:-4px 0 4px">${chips('aCamps', o.campaigns.map((c) => c.name))}</div><div class="note" id="aCampsHint"></div>
  <div class="sec-h">Installs and users: Firebase</div>
  <label class="fld">Firebase / Google Analytics 4 property ID<input id="aProp" list="dlProp" value="${esc(cur.firebaseProperty)}" placeholder="e.g. 412345678"></label>
  <datalist id="dlProp">${o.properties.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</datalist>
  <div class="sec-h">GST</div>
  <label class="fld" style="max-width:240px">GST rate for this app (%), blank = use the default<input id="aGst" type="number" min="0" max="100" step="0.01" value="${cur.gstRate != null ? cur.gstRate : ''}"></label>
  <div class="err" id="mErr"></div><div class="head-actions" style="justify-content:flex-end"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" id="aSave">${a ? 'Save changes' : 'Add app'}</button></div>`);
  const lines = (id) => $(id).value.split('\n').map((s) => s.trim()).filter(Boolean);
  const hint = () => {
    const u = lines('#aUnits'), c = lines('#aCamps');
    $('#aUnitsHint').textContent = u.length ? `Matches ${o.adUnits.filter((x) => u.some((p) => x.toLowerCase().includes(p.toLowerCase()))).length} of ${o.adUnits.length} ad units` : '';
    $('#aCampsHint').textContent = c.length ? `Matches ${o.campaigns.filter((x) => c.some((p) => p === x.id || x.name.toLowerCase().includes(p.toLowerCase()))).length} of ${o.campaigns.length} campaigns` : '';
  };
  $('#aUnits').oninput = hint; $('#aCamps').oninput = hint; hint();
  $('#modalBody').onclick = (e) => { const b = e.target.closest('[data-chip]'); if (!b) return; const ta = $('#' + b.dataset.chip), cur2 = ta.value.split('\n').map((s) => s.trim()).filter(Boolean); if (!cur2.includes(b.dataset.v)) { cur2.push(b.dataset.v); ta.value = cur2.join('\n'); hint(); } };
  $('#aSave').onclick = async () => {
    const body = { name: $('#aName').value, platform: $('#aPlat').value, admobAppId: $('#aAdmob').value, adManagerUnits: lines('#aUnits'), adsCampaigns: lines('#aCamps'), firebaseProperty: $('#aProp').value, gstRate: $('#aGst').value };
    try { if (a) await api('/apps/' + a.id, { method: 'PATCH', body }); else await api('/apps', { method: 'POST', body }); closeModal(); toast('Saved'); resetFinance(); loadApps(); }
    catch (err) { $('#mErr').textContent = err.message; }
  };
}

/* ================= events ================= */
document.addEventListener('click', async (e) => {
  const fv = e.target.closest('#view-finance'), av = e.target.closest('#view-apps'); if (!fv && !av) return; const el = (s) => e.target.closest(s);
  if (fv) {
    const p = el('[data-fp]'); if (p) { FQ.preset = p.dataset.fp; fSync(); if (FQ.preset !== 'CUSTOM') fRun(); return; }
    const g = el('[data-fg]'); if (g) { FQ.group = g.dataset.fg.split(','); fSync(); return fRun(); }
    const s = el('[data-fs]'); if (s) { fSort = { id: s.dataset.fs, dir: fSort && fSort.id === s.dataset.fs ? -fSort.dir : -1 }; return fTable(); }
    const a = (el('[data-fa]') || {}).dataset; if (!a) return;
    if (a.fa === 'run') return fRun(); if (a.fa === 'csv') return fCsv(); if (a.fa === 'apps' || a.fa === 'settings') return showTab('apps');
  }
  if (av) {
    const b = el('[data-aa]'); if (!b) return; const d = b.dataset, apps = $('#view-apps')._apps || [];
    if (d.aa === 'new') return appForm(null);
    if (d.aa === 'edit') return appForm(apps.find((x) => x.id === d.id));
    if (d.aa === 'del') { const a = apps.find((x) => x.id === d.id); return confirmBox('Delete ' + a.name + '?', 'This removes the app and its links. Revenue and spend for it will show as "not linked". Team members who had access to it lose that access.', 'Delete', async () => { try { await api('/apps/' + a.id, { method: 'DELETE' }); toast('App deleted'); resetFinance(); loadApps(); } catch (err) { toast(err.message); } }); }
    if (d.aa === 'demo') { try { const r = await api('/apps/demo', { method: 'POST', body: {} }); toast(r.added + ' demo apps added'); resetFinance(); loadApps(); } catch (err) { toast(err.message); } return; }
    if (d.aa === 'saveGst') { try { await api('/finance/settings', { method: 'PUT', body: { gstRate: $('#gstRate').value, gstOnExpense: $('#gstExp').checked, gstOnRevenue: $('#gstRev').checked } }); toast('GST settings saved'); resetFinance(); loadApps(); } catch (err) { toast(err.message); } }
  }
});
document.addEventListener('change', (e) => { if (e.target.id === 'fStart') FQ.start = e.target.value; if (e.target.id === 'fEnd') FQ.end = e.target.value; });
