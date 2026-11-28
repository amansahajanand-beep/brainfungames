import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Doughnut, Line } from 'react-chartjs-2';
import { api } from '../lib/api.js';
import { useAuth, useToast } from '../context/providers.jsx';
import { fmt, metricIcon, PRESETS, prettyRange, previousRange } from '../lib/format.js';
import { lineOptions, useChartColors } from '../lib/charts.js';
import { CountUp, Delta, HelpTip, Icon, PeriodPicker, Spark } from '../components/ui.jsx';

const KPIS = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'PAGE_VIEWS_RPM'];

function RankCard({ title, report, pm, col, goId, onGo }) {
  if (!report) return null;
  const dim = report.columns.find((c) => c.type === 'dimension'), tot = report.rows.reduce((s, x) => s + (x[col.id] || 0), 0) || 1;
  const rows = report.rows.slice().sort((a, b) => b[col.id] - a[col.id]).slice(0, 6), max = rows.length ? rows[0][col.id] || 1 : 1;
  return (
    <div className="card rank">
      <div className="card-head"><h3>{title}</h3><span className="sp" /><button className="linkish-btn" onClick={() => onGo(goId)}>Full report →</button></div>
      {rows.length ? rows.map((x, i) => (
        <div className="rk" key={i}>
          <div className="rk-top"><span className="rk-n">{i + 1}</span><span className="rk-name" title={x[dim.id]}>{x[dim.id]}</span><span className="rk-v">{fmt(x[col.id], col, report.currency)}</span><span className="rk-p">{((x[col.id] / tot) * 100).toFixed(0)}%</span></div>
          <div className="rk-bar"><i style={{ width: Math.max(2, (x[col.id] / max) * 100).toFixed(1) + '%', background: 'var(--accent)', opacity: (1 - i * 0.13).toFixed(2) }} /></div>
        </div>
      )) : <div className="note" style={{ padding: '12px 0' }}>No data in this period.</div>}
    </div>
  );
}

export default function Overview() {
  const { me } = useAuth(); const toast = useToast(), navigate = useNavigate(), colors = useChartColors();
  const [preset, setPreset] = useState('LAST_30_DAYS'), [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [data, setData] = useState(null), [err, setErr] = useState(''), [metric, setMetric] = useState(null);
  const token = useRef(0);

  const haveM = (id) => me.metrics.some((m) => m.id === id), haveD = (id) => me.dimensions.some((d) => d.id === id);
  const metricCol = (id) => me.metrics.find((m) => m.id === id) || { id, label: id, format: 'number' };
  const kp = useMemo(() => { const l = KPIS.filter(haveM); return l.length ? l : me.metrics.slice(0, 4).map((m) => m.id); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps
  const pm = haveM('ESTIMATED_EARNINGS') ? 'ESTIMATED_EARNINGS' : me.metrics[0] && me.metrics[0].id;

  const load = useCallback(async (p, s, e) => {
    if (!me.metrics.length) return;
    if (p === 'CUSTOM' && (!s || !e)) return toast('Choose a start and end date');
    const tok = ++token.current; setErr(''); setData(null);
    const post = (dims, mets, limit, range) => api('/report', { method: 'POST', body: { metrics: mets, dimensions: dims, limit, filters: [], metricFilters: [], dateRange: range || { preset: p, start: s, end: e } } });
    const scope = me.scopeDimension;
    const wants = [['trend', ['DATE'], kp, 1000], ['site', [scope], [pm], 500], ['country', ['COUNTRY_NAME'], [pm], 500], ['device', ['PLATFORM_TYPE_NAME'], [pm], 50], ['unit', ['AD_UNIT_NAME'], [pm], 500]]
      .filter((w) => w[1].every(haveD));
    try {
      const totals = await post([], kp, 1);
      const res = await Promise.allSettled([post([], kp, 1, previousRange(totals.range))].concat(wants.map((w) => post(w[1], w[2], w[3]))));
      if (tok !== token.current) return;
      const w = {}; wants.forEach((x, i) => { if (res[i + 1].status === 'fulfilled') w[x[0]] = res[i + 1].value; });
      setData({ totals, prev: res[0].status === 'fulfilled' ? res[0].value.totals : null, w });
      setMetric((m) => (m && kp.includes(m) ? m : kp[0]));
    } catch (x) { if (tok === token.current) setErr(x.message); }
  }, [me]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (preset !== 'CUSTOM') load(preset, start, end); }, [preset, load]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (id) => navigate('/reports', { state: { quick: id, preset, start, end } });

  const head = (
    <div className="page-head">
      <div><h1 className="page-title">Welcome back, {me.user.name.split(' ')[0]}</h1>
        <div className="page-sub">{data ? `${prettyRange(data.totals.range.start, data.totals.range.end)} · compared with the previous ${data.totals.range.days || ''} ${data.totals.range.days === 1 ? 'day' : 'days'}` : 'Here is how your ads are performing.'}</div></div>
      <div className="head-actions">
        <PeriodPicker presets={PRESETS} preset={preset} start={start} end={end} onPreset={setPreset} onStart={setStart} onEnd={setEnd} onApply={() => load(preset, start, end)} />
        <button className="icon-btn" title="Refresh" onClick={() => load(preset, start, end)}><Icon name="refresh" /></button>
        <button className="btn primary" onClick={() => go('')}><Icon name="file" sm /> Detailed reports</button>
      </div>
    </div>
  );
  if (!me.metrics.length) return <div className="card empty">No metrics have been enabled for your account yet. Ask an admin to grant access.</div>;
  if (err) return <>{head}<div className="errbox">{err} <button className="btn small" style={{ marginLeft: 10 }} onClick={() => load(preset, start, end)}>Retry</button></div></>;
  if (!data) return <>{head}<div className="kpis">{[0, 1, 2, 3].map((i) => <div className="skeleton" key={i} />)}</div><div className="ovgrid"><div className="skeleton" style={{ height: 300 }} /><div className="skeleton" style={{ height: 300 }} /></div></>;

  const { totals: tr, prev, w } = data, tot = tr.totals, cur = tr.currency, pmCol = metricCol(pm);
  if (!kp.some((id) => tot && tot[id])) return <>{head}<div className="card empty-state"><Icon name="search" /><h3>No data for this period</h3><p>Nothing was recorded for the selected dates. Try a longer period.</p><button className="btn primary" onClick={() => setPreset('LAST_90_DAYS')}>Show last 90 days</button></div></>;

  const trows = w.trend ? w.trend.rows.slice().sort((a, b) => (a.DATE > b.DATE ? 1 : -1)) : null;
  let insights = null;
  if (trows && trows.length > 1) {
    const best = trows.reduce((a, b) => (b[pm] > a[pm] ? b : a)), low = trows.reduce((a, b) => (b[pm] < a[pm] ? b : a)), avg = trows.reduce((s, x) => s + x[pm], 0) / trows.length;
    const siteRows = w.site ? w.site.rows.slice().sort((a, b) => b[pm] - a[pm]) : [], stot = siteRows.reduce((s, x) => s + x[pm], 0), site = siteRows[0], sdim = w.site && w.site.columns.find((c) => c.type === 'dimension');
    insights = (
      <div className="insights">
        <div className="ins"><span>Best day</span><b>{prettyRange(best.DATE, best.DATE)}</b><em>{fmt(best[pm], pmCol, cur)}</em></div>
        <div className="ins"><span>Daily average</span><b>{fmt(avg, pmCol, cur)}</b><em>{pmCol.label.toLowerCase()}</em></div>
        <div className="ins"><span>Slowest day</span><b>{prettyRange(low.DATE, low.DATE)}</b><em>{fmt(low[pm], pmCol, cur)}</em></div>
        {site && stot > 0 && <div className="ins"><span>Top site</span><b>{site[sdim.id]}</b><em>{((site[pm] / stot) * 100).toFixed(0)}% of {pmCol.label.toLowerCase()}</em></div>}
      </div>
    );
  }
  const mcol = metricCol(metric || kp[0]);
  const trendData = trows && { labels: trows.map((x) => x.DATE), datasets: [{ label: mcol.label, data: trows.map((x) => x[mcol.id]), borderColor: colors.accent, backgroundColor: colors.accent + '22', fill: true, borderWidth: 2, tension: 0.3, pointRadius: trows.length > 45 ? 0 : 2.5, pointHoverRadius: 5 }] };
  const dev = w.device && (() => { const dim = w.device.columns.find((c) => c.type === 'dimension'), rows = w.device.rows.slice().sort((a, b) => b[pm] - a[pm]);
    return { labels: rows.map((x) => x[dim.id]), datasets: [{ data: rows.map((x) => x[pm]), backgroundColor: rows.map((_, i) => colors.palette[i % 6]), borderColor: colors.surface, borderWidth: 3 }] }; })();

  return (
    <>
      {head}
      <div className="kpis ov-kpis">
        {kp.map((id) => { const c = metricCol(id); return (
          <div className="card kpi" key={id}>
            <div className="kpi-top"><div className="badge-ic"><Icon name={metricIcon(id)} /></div>{prev && <Delta cur={tot[id]} prev={prev[id]} />}</div>
            <div className="l">{c.label}<HelpTip id={id} /></div><div className="v"><CountUp value={tot[id]} format={c.format} cur={cur} /></div>
            {trows && <Spark vals={trows.map((x) => x[id])} />}
          </div>
        ); })}
      </div>
      {insights}
      {(trendData || dev) && (
        <div className={'ovgrid' + (trendData && dev ? '' : ' one')}>
          {trendData && (
            <div className="card">
              <div className="card-head"><h3>Performance trend</h3><span className="sp" /><div className="metric-pills">{kp.map((id) => <button key={id} className={'pill' + (id === mcol.id ? ' on' : '')} onClick={() => setMetric(id)}>{metricCol(id).label}</button>)}</div></div>
              <div className="chart-wrap" style={{ height: 280 }}><Line data={trendData} options={lineOptions(colors, mcol, cur)} /></div>
            </div>
          )}
          {dev && (
            <div className="card">
              <div className="card-head"><h3>Earnings by device</h3><span className="sp" /><button className="linkish-btn" onClick={() => go('device')}>Full report →</button></div>
              <div className="chart-wrap" style={{ height: 280 }}>
                <Doughnut data={dev} options={{ maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'bottom', labels: { color: colors.muted, usePointStyle: true, boxWidth: 8, padding: 14 } }, tooltip: { padding: 10, cornerRadius: 6, callbacks: { label: (x) => ` ${x.label}: ${fmt(x.parsed, pmCol, cur)}` } } } }} />
              </div>
            </div>
          )}
        </div>
      )}
      <div className="ovtop">
        <RankCard title="Top sites" report={w.site} pm={pm} col={pmCol} goId="site" onGo={go} />
        <RankCard title="Top countries" report={w.country} pm={pm} col={pmCol} goId="country" onGo={go} />
        <RankCard title="Top ad units" report={w.unit} pm={pm} col={pmCol} goId="unit" onGo={go} />
      </div>
    </>
  );
}
