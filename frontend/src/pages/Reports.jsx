import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bar, Line } from 'react-chartjs-2';
import { api } from '../lib/api.js';
import { useAuth, useToast } from '../context/providers.jsx';
import { csvCell, downloadFile, fmt, groupBy, HELP, KC, metricIcon, MOPS, OPS, opLabel, PRESETS, prettyRange, previousRange } from '../lib/format.js';
import { lineOptions, useChartColors } from '../lib/charts.js';
import { Delta, HelpTip, Icon } from '../components/ui.jsx';

const R_PRESETS = PRESETS.filter((p) => p[0] !== 'CUSTOM').concat([['CUSTOM', 'Custom range']]);
const DEFAULT_METRICS = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'PAGE_VIEWS_RPM', 'COST_PER_CLICK'];
const QUICK = [
  ['today', 'Today', 'TODAY', ['DATE']], ['yesterday', 'Yesterday', 'YESTERDAY', ['DATE']], ['last7', 'Last 7 days', 'LAST_7_DAYS', ['DATE']],
  ['site', 'Revenue by site', null, ['@SCOPE'], 'ESTIMATED_EARNINGS'], ['country', 'Country performance', null, ['COUNTRY_NAME'], 'ESTIMATED_EARNINGS'],
  ['device', 'Device split', null, ['PLATFORM_TYPE_NAME'], 'ESTIMATED_EARNINGS'], ['unit', 'Ad unit performance', null, ['AD_UNIT_NAME'], 'ESTIMATED_EARNINGS'],
  ['sitecountry', 'Site × country', null, ['@SCOPE', 'COUNTRY_NAME'], 'ESTIMATED_EARNINGS'], ['best', 'Best days', null, ['DATE'], 'ESTIMATED_EARNINGS'],
];
const TIME = ['DATE', 'WEEK', 'MONTH'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const toggleIn = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

export default function Reports() {
  const { me } = useAuth(); const toast = useToast(), loc = useLocation(), colors = useChartColors();
  const haveM = (id) => me.metrics.some((m) => m.id === id), haveD = (id) => me.dimensions.some((d) => d.id === id);
  const dimIds = (d) => d.map((x) => (x === '@SCOPE' ? me.scopeDimension : x));
  const defMetrics = () => { const l = DEFAULT_METRICS.filter(haveM); return l.length ? l : me.metrics.slice(0, 5).map((m) => m.id); };
  const label = (list, id) => (list.find((x) => x.id === id) || { label: id }).label;
  const dimLabel = (id) => label(me.dimensions, id), metLabel = (id) => label(me.metrics, id);
  const savedKey = 'rviews:' + me.user.id;

  // ---- initial state: shared link (#r=) > link from Overview > defaults
  const fromHash = () => {
    const m = /^#r=(.+)$/.exec(window.location.hash); if (!m) return null;
    try {
      const s = JSON.parse(decodeURIComponent(atob(m[1])));
      const strs = (a, ok) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && ok(x)) : []);
      const q = {
        preset: PRESETS.some((p) => p[0] === s.preset) ? s.preset : 'LAST_30_DAYS',
        start: /^\d{4}-\d\d-\d\d$/.test(s.start) ? s.start : '', end: /^\d{4}-\d\d-\d\d$/.test(s.end) ? s.end : '',
        dims: strs(s.dims, haveD), metrics: strs(s.metrics, haveM),
        filters: (s.filters || []).filter((f) => f && haveD(f.dimension) && OPS.some((o) => o[0] === f.operator)).map((f) => ({ dimension: f.dimension, operator: f.operator, value: String(f.value) })),
        mfilters: (s.mfilters || []).filter((f) => f && haveM(f.metric) && MOPS.some((o) => o[0] === f.operator)).map((f) => ({ metric: f.metric, operator: f.operator, value: String(f.value) })),
      };
      return q.metrics.length ? q : null;
    } catch { return null; }
  };
  const quickQ = (id, base) => {
    const v = id === 'last30' ? ['last30', '', 'LAST_30_DAYS', ['DATE']] : QUICK.find((x) => x[0] === id); if (!v) return null;
    const preset = v[2] || (base && base.preset) || 'LAST_30_DAYS';
    return { q: { preset, start: preset === 'CUSTOM' ? (base && base.start) || '' : '', end: preset === 'CUSTOM' ? (base && base.end) || '' : '', dims: dimIds(v[3]).filter(haveD), metrics: defMetrics(), filters: [], mfilters: [] },
      sort: v[4] && haveM(v[4]) ? { id: v[4], dir: -1 } : null };
  };
  const initial = useMemo(() => {
    const h = fromHash(); if (h) return { q: h, quick: '' };
    const st = loc.state;
    if (st && st.quick !== undefined) { const base = { preset: st.preset, start: st.start, end: st.end }; const r = st.quick ? quickQ(st.quick, base) : null;
      if (r) return { q: r.q, quick: st.quick, sort: r.sort }; return { q: { preset: st.preset || 'LAST_30_DAYS', start: st.start || '', end: st.end || '', dims: haveD('DATE') ? ['DATE'] : [], metrics: defMetrics(), filters: [], mfilters: [] }, quick: '' }; }
    return { q: { preset: 'LAST_30_DAYS', start: '', end: '', dims: haveD('DATE') ? ['DATE'] : [], metrics: defMetrics(), filters: [], mfilters: [] }, quick: haveD('DATE') ? 'last30' : '' };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [q, setQ] = useState(initial.q), [quick, setQuick] = useState(initial.quick), [open, setOpen] = useState(false);
  const [rr, setRR] = useState(null), [rp, setRP] = useState(null), [loading, setLoading] = useState(true), [err, setErr] = useState(''), [updated, setUpdated] = useState(null);
  const [sort, setSort] = useState(initial.sort || null), [page, setPage] = useState(0), [size, setSize] = useState(50), [search, setSearch] = useState(''), [dense, setDense] = useState('compact'), [chartMetric, setChartMetric] = useState(null);
  const tok = useRef(0);

  const bodyOf = (qq, extra = {}) => ({ metrics: qq.metrics, dimensions: qq.dims, limit: 10000, dateRange: { preset: qq.preset, start: qq.start, end: qq.end }, filters: qq.filters, metricFilters: qq.mfilters, ...extra });
  const run = useCallback(async (qq, opts = {}) => {
    if (!qq.metrics.length) return toast('Pick at least one metric');
    if (qq.preset === 'CUSTOM' && (!qq.start || !qq.end)) return toast('Choose a start and end date');
    const t = ++tok.current; setLoading(true); setErr(''); setPage(0); setSearch('');
    try {
      const res = await api('/report', { body: bodyOf(qq) }); if (t !== tok.current) return;
      let prev = null;
      if (res.totals && !qq.mfilters.length) { try { prev = (await api('/report', { body: bodyOf(qq, { dimensions: [], limit: 1, dateRange: previousRange(res.range) }) })).totals; } catch { prev = null; } }
      if (t !== tok.current) return;
      const tc = res.columns.find((c) => c.type === 'dimension' && TIME.includes(c.id));
      setRR(res); setRP(prev); setUpdated(new Date()); setChartMetric((m) => (m && qq.metrics.includes(m) ? m : qq.metrics[0]));
      setSort(opts.sort || (opts.keepSort ? (s) => s || (tc ? { id: tc.id, dir: -1 } : { id: qq.metrics[0], dir: -1 }) : tc ? { id: tc.id, dir: -1 } : { id: qq.metrics[0], dir: -1 }));
    } catch (e) { if (t === tok.current) setErr(e.message); } finally { if (t === tok.current) setLoading(false); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { run(q, { sort: initial.sort || undefined }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const applyQuick = (id) => { const r = quickQ(id, q); if (!r) return; setQ(r.q); setQuick(id); run(r.q, { sort: r.sort || undefined }); };
  const setPreset = (p) => { const nq = { ...q, preset: p, ...(p === 'CUSTOM' ? {} : { start: '', end: '' }) }; setQ(nq); setQuick(''); if (p !== 'CUSTOM') run(nq, { keepSort: true }); };
  const edit = (patch) => { setQ((x) => ({ ...x, ...patch })); setQuick(''); };
  const reset = () => { const nq = { preset: 'LAST_30_DAYS', start: '', end: '', dims: haveD('DATE') ? ['DATE'] : [], metrics: defMetrics(), filters: [], mfilters: [] }; setQ(nq); setQuick(haveD('DATE') ? 'last30' : ''); run(nq); };
  const apply = () => { setOpen(false); run(q); };

  // ---- table data
  const dimCols = rr ? rr.columns.filter((c) => c.type === 'dimension') : [], metCols = rr ? rr.columns.filter((c) => c.type === 'metric') : [];
  const rows = useMemo(() => {
    if (!rr) return [];
    let r = rr.rows.slice();
    if (search) r = r.filter((x) => dimCols.some((d) => String(x[d.id]).toLowerCase().includes(search)));
    if (sort) r.sort((a, b) => (a[sort.id] > b[sort.id] ? 1 : a[sort.id] < b[sort.id] ? -1 : 0) * sort.dir);
    return r;
  }, [rr, search, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(rows.length / size)), pg = Math.min(page, pages - 1), pageRows = rows.slice(pg * size, pg * size + size);

  const exportFile = (kind) => {
    if (!rr) return toast('Run a report first');
    const base = `adsense_report_${rr.range.start}_${rr.range.end}`;
    if (kind === 'csv') downloadFile(base + '.csv', 'text/csv', [rr.columns.map((c) => csvCell(c.label)).join(',')].concat(rows.map((x) => rr.columns.map((c) => csvCell(x[c.id])).join(','))).join('\n'));
    else downloadFile(base + '.xls', 'application/vnd.ms-excel', `<html><head><meta charset="utf-8"></head><body><table border="1"><tr>${rr.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}</tr>${rows.map((x) => `<tr>${rr.columns.map((c) => `<td>${esc(x[c.id])}</td>`).join('')}</tr>`).join('')}</table></body></html>`);
  };
  const copyLink = async () => {
    const url = window.location.origin + window.location.pathname + '#r=' + btoa(encodeURIComponent(JSON.stringify(q)));
    try { await navigator.clipboard.writeText(url); toast('Link copied. It opens this exact report'); } catch { history.replaceState(null, '', '#r=' + url.split('#r=')[1]); toast('Link is in the address bar. Copy it from there'); }
  };

  if (!me.metrics.length) return <div className="card empty">No metrics have been enabled for your account yet. Ask an admin to grant access.</div>;
  const nf = q.filters.length + q.mfilters.length;
  const sub = rr ? `${prettyRange(rr.range.start, rr.range.end)} · ${q.dims.length ? 'grouped by ' + q.dims.map((d) => dimLabel(d).toLowerCase()).join(' › ') : 'total only'}${nf ? ` · ${nf} filter${nf > 1 ? 's' : ''}` : ''}` : 'Build a detailed report: choose a period, how to group the data, and which numbers to show.';

  return (
    <>
      <div className="page-head">
        <div><h1 className="page-title">Reports</h1><div className="page-sub">{sub}</div></div>
        <div className="head-actions">
          <button className="btn" onClick={copyLink}><Icon name="link" sm /> Copy link</button>
          {me.effective.canExport && <><button className="btn" onClick={() => exportFile('csv')}><Icon name="download" sm /> CSV</button><button className="btn" onClick={() => exportFile('xls')}><Icon name="download" sm /> Excel</button></>}
        </div>
      </div>
      <div className="quick-row"><span className="quick-label">Quick views</span>
        <div className="pills">
          {[['last30', 'Last 30 days'], ...QUICK.filter((v) => dimIds(v[3]).every(haveD)).map((v) => [v[0], v[1]])].map(([id, l]) => <button key={id} className={'pill' + (quick === id ? ' on' : '')} onClick={() => applyQuick(id)}>{l}</button>)}
        </div>
      </div>

      <Builder {...{ q, edit, setPreset, open, setOpen, apply, reset, me, haveD, haveM, dimLabel, metLabel, savedKey, setQ, setQuick, run, toast }} />

      {err ? <div className="errbox">{err} <button className="btn small" style={{ marginLeft: 10 }} onClick={apply}>Retry</button></div>
        : loading || !rr ? <><div className="sumrow">{[0, 1, 2, 3].map((i) => <div className="skeleton" key={i} />)}</div><div className="skeleton" style={{ height: 320 }} /></>
          : !rr.rows.length ? (
            <div className="card empty-state"><Icon name="search" /><h3>No data for this report</h3><p>Nothing matched this period and these filters. Try a wider period or remove a filter.</p>
              <div className="head-actions" style={{ justifyContent: 'center' }}><button className="btn primary" onClick={() => setPreset('LAST_90_DAYS')}>Show last 90 days</button>
                {nf > 0 && <button className="btn" onClick={() => { const nq = { ...q, filters: [], mfilters: [] }; setQ(nq); run(nq, { keepSort: true }); }}>Clear filters</button>}</div></div>
          ) : (
            <Results {...{ rr, rp, me, updated, metCols, dimCols, colors, chartMetric, setChartMetric, sort, setSort, search, setSearch, dense, setDense, size, setSize, pageRows, pg, pages, setPage, total: rows.length }} />
          )}
    </>
  );
}

function Builder({ q, edit, setPreset, open, setOpen, apply, reset, me, haveD, haveM, dimLabel, metLabel, savedKey, setQ, setQuick, run, toast }) {
  const [fb, setFb] = useState('dim'), [field, setField] = useState(''), [op, setOp] = useState(''), [val, setVal] = useState('');
  const [dimSearch, setDimSearch] = useState(''), [metSearch, setMetSearch] = useState(''), [values, setValues] = useState([]), [saveName, setSaveName] = useState('');
  // saved reports live in the database (per person); reports saved in this browser before that are moved over once
  const [saved, setSaved] = useState([]);
  const reload = async () => { try { setSaved((await api('/saved-reports')).reports); } catch { /* keep the list as it is */ } };
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let { reports } = await api('/saved-reports');
        const old = JSON.parse(localStorage.getItem(savedKey) || '[]');
        if (old.length && !reports.length) { for (const x of old) { try { await api('/saved-reports', { body: { name: x.name, config: x.q } }); } catch { /* skip */ } } localStorage.removeItem(savedKey); reports = (await api('/saved-reports')).reports; }
        if (alive) setSaved(reports);
      } catch { /* optional */ }
    })();
    return () => { alive = false; };
  }, [savedKey]);
  const fields = fb === 'dim' ? me.dimensions.map((d) => [d.id, d.label]) : me.metrics.map((m) => [m.id, m.label]), ops = fb === 'dim' ? OPS : MOPS;
  const f = field && fields.some((x) => x[0] === field) ? field : fields[0] && fields[0][0], o = op && ops.some((x) => x[0] === op) ? op : ops[0][0];
  useEffect(() => { if (!open || fb !== 'dim' || !f) return; let live = true; api('/values?dimension=' + encodeURIComponent(f)).then((r) => live && setValues(r.values)).catch(() => live && setValues([])); return () => { live = false; }; }, [open, fb, f]);
  const addFilter = () => {
    if (val.trim() === '') return toast('Type a value for the filter');
    if (fb === 'dim') edit({ filters: [...q.filters, { dimension: f, operator: o, value: val.trim() }] }); else edit({ mfilters: [...q.mfilters, { metric: f, operator: o, value: val.trim() }] });
    setVal('');
  };
  const dimGroups = Object.entries(groupBy(me.dimensions)), metGroups = Object.entries(groupBy(me.metrics));
  const chips = [...q.filters.map((x, i) => [`${dimLabel(x.dimension)}`, x, () => edit({ filters: q.filters.filter((_, j) => j !== i) })]), ...q.mfilters.map((x, i) => [`${metLabel(x.metric)}`, x, () => edit({ mfilters: q.mfilters.filter((_, j) => j !== i) })])];
  const nf = chips.length;

  return (
    <div className="card builder">
      <div className="card-head builder-head">
        <button className="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}><span className="caret">{open ? '▾' : '▸'}</span> <h3>Report builder</h3></button>
        <span className="note">{q.dims.length} grouping{q.dims.length === 1 ? '' : 's'} · {q.metrics.length} metric{q.metrics.length === 1 ? '' : 's'} · {nf} filter{nf === 1 ? '' : 's'}</span>
        <span className="sp" />
        <button className="btn small" onClick={() => setOpen(!open)}>{open ? 'Hide options' : 'Customize'}</button>
        <button className="btn small" onClick={reset}>↺ Reset</button>
        <button className="btn primary" onClick={apply}><Icon name="refresh" sm /> Apply report</button>
      </div>
      {open && (
        <div className="builder-body">
          <div className="bsec"><div className="sec-h">1 · Period</div>
            <div className="seg wrapseg">{R_PRESETS.map(([k, l]) => <button key={k} className={q.preset === k ? 'on' : ''} onClick={() => setPreset(k)}>{l}</button>)}</div>
            {q.preset === 'CUSTOM' && (
              <div className="date-custom" style={{ marginTop: 8 }}>
                <input type="date" value={q.start} onChange={(e) => { const nq = { ...q, start: e.target.value }; setQ(nq); setQuick(''); if (nq.start && nq.end) run(nq, { keepSort: true }); }} />
                <span className="muted">to</span>
                <input type="date" value={q.end} onChange={(e) => { const nq = { ...q, end: e.target.value }; setQ(nq); setQuick(''); if (nq.start && nq.end) run(nq, { keepSort: true }); }} />
              </div>
            )}
          </div>
          <div className="bsec"><div className="sec-h">2 · Group by <span className="muted-s">(order of selection = column order; none = one total row)</span></div>
            {q.dims.length > 0 && <div className="order">{q.dims.map((d, i) => <span key={d}>{i > 0 && <span className="arrow"> → </span>}<span className="ochip">{i + 1}. {dimLabel(d)}<button aria-label="Remove" onClick={() => edit({ dims: q.dims.filter((x) => x !== d) })}>✕</button></span></span>)}</div>}
            <input className="mini-search" placeholder="Search dimensions…" value={dimSearch} onChange={(e) => setDimSearch(e.target.value)} />
            <div className="pickgrid">{dimGroups.map(([g, l]) => <GroupChips key={g} g={g} list={l.filter((d) => d.label.toLowerCase().includes(dimSearch.toLowerCase()))} on={(id) => q.dims.includes(id)} click={(id) => edit({ dims: toggleIn(q.dims, id) })} />)}</div></div>
          <div className="bsec"><div className="sec-h">3 · Metrics <button className="btn small" onClick={() => edit({ metrics: me.metrics.map((m) => m.id) })}>All</button> <button className="btn small" onClick={() => edit({ metrics: [] })}>None</button></div>
            <input className="mini-search" placeholder="Search metrics…" value={metSearch} onChange={(e) => setMetSearch(e.target.value)} />
            <div className="pickgrid">{metGroups.map(([g, l]) => <GroupChips key={g} g={g} list={l.filter((m) => m.label.toLowerCase().includes(metSearch.toLowerCase()))} on={(id) => q.metrics.includes(id)} click={(id) => edit({ metrics: toggleIn(q.metrics, id) })} tip />)}</div></div>
          <div className="bsec"><div className="sec-h">4 · Filters</div>
            <div className="seg" style={{ marginBottom: 8 }}><button className={fb === 'dim' ? 'on' : ''} onClick={() => { setFb('dim'); setField(''); setOp(''); }}>Dimension</button><button className={fb === 'metric' ? 'on' : ''} onClick={() => { setFb('metric'); setField(''); setOp(''); }}>Metric value</button></div>
            <div className="frow">
              <select value={f} onChange={(e) => setField(e.target.value)}>{fields.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <select value={o} onChange={(e) => setOp(e.target.value)}>{ops.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <input list="valuesList" type={fb === 'metric' ? 'number' : 'text'} step={fb === 'metric' ? 'any' : undefined} placeholder={fb === 'metric' ? 'Number' : 'Value'} value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFilter(); } }} />
              <datalist id="valuesList">{values.map((v) => <option key={v} value={v} />)}</datalist>
              <button className="btn" onClick={addFilter}><Icon name="plus" sm /> Add</button>
            </div>
            <div className="chips" style={{ margin: '10px 0 0' }}>
              {chips.length ? chips.map(([l, x, rm], i) => <span className="fchip" key={i}>{l} <i>{opLabel(x.operator)}</i> {x.value}<button aria-label="Remove filter" onClick={rm}>✕</button></span>) : <span className="note">No filters. The report covers everything you can access.</span>}
            </div></div>
          <div className="bsec savedrow"><div className="sec-h">Saved reports</div>
            <div className="chips">{saved.length ? saved.map((x, i) => (
              <span className="fchip" key={i}><button className="linkish" onClick={() => { setQ(x.config); setQuick(''); run(x.config); }}>{x.name}</button><button aria-label="Delete saved report" onClick={async () => { try { await api('/saved-reports/' + x.id, { method: 'DELETE' }); reload(); } catch (e) { toast(e.message); } }}>✕</button></span>
            )) : <span className="note">None yet.</span>}</div>
            <div className="frow" style={{ maxWidth: 420, marginTop: 8, gridTemplateColumns: '1fr auto' }}>
              <input placeholder="Name this report…" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
              <button className="btn" onClick={async () => { if (!saveName.trim()) return toast('Give the report a name'); try { await api('/saved-reports', { body: { name: saveName.trim(), config: q } }); setSaveName(''); toast('Report saved'); reload(); } catch (e) { toast(e.message); } }}><Icon name="bookmark" sm /> Save</button>
            </div></div>
        </div>
      )}
    </div>
  );
}

function GroupChips({ g, list, on, click, tip }) {
  if (!list.length) return null;
  return (
    <>
      <div className="pg-group">{g}</div>
      {list.map((x) => <button key={x.id} className={'pickchip' + (on(x.id) ? ' on' : '')} title={tip ? HELP[x.id] || '' : undefined} onClick={() => click(x.id)}>{x.label}</button>)}
    </>
  );
}

function Results({ rr, rp, me, updated, metCols, dimCols, colors, chartMetric, setChartMetric, sort, setSort, search, setSearch, dense, setDense, size, setSize, pageRows, pg, pages, setPage, total }) {
  const cur = rr.currency, t = rr.totals;
  const time = dimCols.length === 1 && TIME.includes(dimCols[0].id);
  const mcol = metCols.find((c) => c.id === chartMetric) || metCols[0];
  const chartRows = useMemo(() => {
    let r = rr.rows.slice();
    r = time ? r.sort((a, b) => (a[dimCols[0].id] > b[dimCols[0].id] ? 1 : -1)) : r.sort((a, b) => b[mcol.id] - a[mcol.id]).slice(0, 15);
    return r;
  }, [rr, mcol, time]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = chartRows.map((x) => (dimCols.length ? dimCols.map((d) => x[d.id]).join(' · ') : 'Total'));
  const ds = { label: mcol.label, data: chartRows.map((x) => x[mcol.id]), borderColor: colors.accent, borderWidth: 2 };
  const title = !dimCols.length ? 'Overview' : time ? 'Trend over time' : 'Top 15 by ' + dimCols.map((x) => x.label.toLowerCase()).join(' › ');
  const barCol = (sort && metCols.find((c) => c.id === sort.id)) || metCols[0];
  const max = Math.max(...pageRows.concat(rr.rows).map((x) => x[barCol.id] || 0), 0) || 1;
  const from = total ? pg * size + 1 : 0, to = Math.min(total, (pg + 1) * size);

  return (
    <>
      <div className="sumrow">
        {t && metCols.slice(0, 4).map((c, i) => (
          <div className="sumcard" key={c.id} style={{ '--kc': `var(${KC[i % 6]})` }}>
            <span className="badge-ic"><Icon name={metricIcon(c.id)} /></span>
            <div className="sc-body"><div className="sc-l">Total {c.label.toLowerCase()}<HelpTip id={c.id} /></div><div className="sc-v">{fmt(t[c.id], c, cur)} {rp && <Delta cur={t[c.id]} prev={rp[c.id]} />}</div></div>
          </div>
        ))}
        <div className="sumcard" style={{ '--kc': 'var(--c5)' }}><span className="badge-ic"><Icon name="layers" /></span><div className="sc-body"><div className="sc-l">Rows in report</div><div className="sc-v">{rr.rows.length.toLocaleString()}</div></div></div>
      </div>
      <div className="livepill"><span className="dot" />{rr.source === 'database' ? 'Stored data' + (rr.dataAsOf ? ' · synced ' + new Date(rr.dataAsOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '') : (me.mode === 'live' ? 'Live from AdSense' : 'Demo data') + (updated ? ' · updated ' + updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')}</div>
      <div className="card mb">
        <div className="card-head"><h3>{title}</h3><span className="sp" />
          <label className="note">Metric <select className="inline-sel" value={mcol.id} onChange={(e) => setChartMetric(e.target.value)}>{metCols.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label></div>
        <div className="chart-wrap" style={{ height: 280 }}>
          {time ? <Line data={{ labels, datasets: [{ ...ds, backgroundColor: colors.accent + '22', fill: true, tension: 0.3, pointRadius: labels.length > 45 ? 0 : 2.5 }] }} options={lineOptions(colors, mcol, cur, { ticks: 12 })} />
            : <Bar data={{ labels, datasets: [{ ...ds, backgroundColor: colors.accent, borderRadius: 4, maxBarThickness: 36 }] }} options={lineOptions(colors, mcol, cur, { ticks: 12 })} />}
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Detailed data</h3><span className="sp" />
          <div className="searchbox"><Icon name="search" sm /><input placeholder="Search rows…" value={search} onChange={(e) => { setSearch(e.target.value.toLowerCase()); setPage(0); }} /></div>
          <div className="seg" role="group" aria-label="Table density"><button className={dense === 'compact' ? 'on' : ''} onClick={() => setDense('compact')}>Compact</button><button className={dense === 'comfortable' ? 'on' : ''} onClick={() => setDense('comfortable')}>Comfortable</button></div>
          <label className="note">Rows <select className="inline-sel" value={size} onChange={(e) => { setSize(+e.target.value); setPage(0); }}>{[25, 50, 100, 250].map((n) => <option key={n}>{n}</option>)}</select></label></div>
        <div className="tbl"><table className={'dense-' + dense}>
          <thead><tr><th className="rownum">#</th>{rr.columns.map((c) => {
            const on = sort && sort.id === c.id;
            return <th key={c.id} className={(c.type === 'metric' ? 'num ' : '') + (on ? 'sorted' : '')} onClick={() => setSort({ id: c.id, dir: on ? -sort.dir : -1 })}>{c.label}<span className="sortic">{on ? (sort.dir > 0 ? '↑' : '↓') : '↕'}</span></th>;
          })}</tr></thead>
          <tbody>
            {pageRows.map((x, i) => (
              <tr key={i}><td className="rownum">{pg * size + i + 1}</td>
                {rr.columns.map((c) => c.type === 'metric'
                  ? <td key={c.id} className={'num' + (c.id === barCol.id ? ' bar' : '')} style={c.id === barCol.id ? { '--w': Math.max(0, (x[c.id] / max) * 100).toFixed(1) + '%' } : undefined}>{fmt(x[c.id], c, cur)}</td>
                  : <td key={c.id}>{x[c.id]}</td>)}
              </tr>
            ))}
            {!pageRows.length && <tr><td colSpan={rr.columns.length + 1} className="empty">No rows match your search.</td></tr>}
          </tbody>
          {t && <tfoot><tr><td className="rownum" />{rr.columns.map((c, i) => <td key={c.id} className={c.type === 'metric' ? 'num' : ''}>{c.type === 'metric' ? fmt(t[c.id], c, cur) : i === 0 ? 'Total' : ''}</td>)}</tr></tfoot>}
        </table></div>
        <div className="pager"><span>{from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()} rows</span><span className="sp" />
          {pages > 1 && <><button className="btn small" disabled={pg === 0} onClick={() => setPage(pg - 1)}>Prev</button><span>{pg + 1} / {pages}</span><button className="btn small" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next</button></>}</div>
      </div>
    </>
  );
}
