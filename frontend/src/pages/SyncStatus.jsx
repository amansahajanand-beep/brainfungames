import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useConfirm, useToast } from '../context/providers.jsx';
import { Icon } from '../components/ui.jsx';

const ago = (iso) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
};
const clock = (iso) => (iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
function describeCron(expr) {
  let m;
  if ((m = /^(\d+) \* \* \* \*$/.exec(expr))) return `every hour at :${m[1].padStart(2, '0')}`;
  if ((m = /^(\d+) (\d+) \* \* \*$/.exec(expr))) return `every day at ${m[2].padStart(2, '0')}:${m[1].padStart(2, '0')}`;
  if ((m = /^\*\/(\d+) \* \* \* \*$/.exec(expr))) return `every ${m[1]} minutes`;
  return expr;
}
const took = (r) => (r.finished_at ? Math.max(1, Math.round((new Date(r.finished_at) - new Date(r.started_at)) / 1000)) + ' s' : '…');
const JOB = { today: 'Hourly (today)', recent: 'Daily (30 days)', backfill: 'History', manual: 'Manual' };

export default function SyncStatus() {
  const toast = useToast(), confirm = useConfirm();
  const [st, setSt] = useState(null), [err, setErr] = useState(''), [range, setRange] = useState({ start: '', end: '' });
  const load = useCallback(async () => { try { setSt(await api('/sync/status')); setErr(''); } catch (e) { setErr(e.message); } }, []);
  const active = st && st.running && st.running.length > 0;
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(load, active ? 3000 : 15000); return () => clearInterval(t); }, [load, active]);

  const run = async (job, extra = {}) => {
    try { await api('/sync/run', { body: { job, ...extra } }); toast('Started. Progress shows below.'); setTimeout(load, 600); } catch (e) { toast(e.message); }
  };
  const rewalk = async () => {
    if (!(await confirm({ title: 'Walk the history again?', message: 'The whole history is fetched again from AdSense, oldest part last. Reports keep using the stored data meanwhile.', yes: 'Start' }))) return;
    try { await api('/sync/backfill/reset', { body: {} }); toast('Started'); setTimeout(load, 600); } catch (e) { toast(e.message); }
  };

  if (err) return <div className="errbox">{err}</div>;
  if (!st) return <div className="skeleton" style={{ height: 240 }} />;
  const head = <div className="page-head"><div><h1 className="page-title">Data sync</h1><div className="page-sub">AdSense numbers are copied into the database on a schedule, so reports are fast and history is kept.</div></div></div>;

  if (!st.database.configured) {
    return (
      <>{head}
        <div className="card empty-state"><Icon name="layers" /><h3>No database connected</h3>
          <p>Reports currently read straight from AdSense (or the demo data). To store the data, create an empty PostgreSQL database and add these to <code>backend/.env</code>, then restart the server:</p>
          <pre className="envbox">PG_HOST=127.0.0.1{'\n'}PG_PORT=5432{'\n'}PG_USER=...{'\n'}PG_PASSWORD=...{'\n'}PG_DATABASE=adsense_hub</pre>
          <p className="muted">The tables are created automatically, and your current users and settings are copied in the first time.</p></div></>
    );
  }
  if (!st.database.ready) return <>{head}<div className="errbox">The database is not reachable: {st.database.error || 'unknown error'}. Check the PG_* settings in backend/.env.</div></>;

  const b = st.backfill, sc = st.schedule;
  const live = st.mode === 'live';
  return (
    <>{head}
      <div className="syncgrid">
        <div className="card syncbox"><div className="l">Data source</div><div className="v">{live ? 'Live AdSense' : 'Demo data'}</div><div className="fsub">{live ? st.account : 'Connect Google to store your real data'}</div></div>
        <div className="card syncbox"><div className="l">Stored</div><div className="v">{st.stored ? (st.days || 0).toLocaleString() + ' days' : 'Nothing yet'}</div><div className="fsub">{st.firstDate ? `${st.firstDate} → ${st.lastDate} · ${(st.grainRows || 0).toLocaleString()} detail rows` : 'The first sync runs at start-up'}</div></div>
        <div className="card syncbox"><div className="l">Hourly sync (today)</div><div className={'v ' + (st.lastTodayError ? 'neg' : '')}>{st.lastTodayError ? 'Failed' : ago(st.lastTodaySyncAt)}</div><div className="fsub">{st.lastTodayError ? st.lastTodayError : `${describeCron(sc.today)} · ${sc.timezone}`}</div></div>
        <div className="card syncbox"><div className="l">Daily sync (30 days)</div><div className="v">{ago(st.lastRecentSyncAt)}</div><div className="fsub">{describeCron(sc.recent)} · {sc.timezone}</div></div>
        <div className="card syncbox"><div className="l">History</div>
          <div className={'v ' + (b && b.lastError ? 'neg' : b && b.done ? 'pos' : '')}>{!b ? '–' : b.lastError ? 'Retrying' : b.done ? 'Complete' : 'In progress'}</div>
          <div className="fsub">{!b ? 'Starts after the first sync' : b.lastError ? b.lastError : b.done ? `Back to ${b.coveredFrom}` : `Back to ${b.coveredFrom || '…'} so far · ${describeCron(sc.backfill)}`}</div></div>
        <div className="card syncbox"><div className="l">Scheduler</div><div className={'v ' + (st.disabled ? '' : 'pos')}>{st.disabled ? 'Off here' : 'On'}</div><div className="fsub">{st.disabled ? 'SYNC_DISABLED is set; a separate worker may run it' : active ? 'Working now…' : 'Waiting for the next run'}</div></div>
      </div>

      <div className="card mb">
        <div className="card-head"><h3>Run now</h3><span className="sp" />{active && <span className="tag warn">Running: {st.running.map((r) => r.split(':')[0]).join(', ')}</span>}</div>
        <div className="head-actions" style={{ flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => run('today')}><Icon name="refresh" sm /> Sync today</button>
          <button className="btn" onClick={() => run('recent')}>Re-sync last 30 days</button>
          <button className="btn" onClick={() => run('backfill')} disabled={b && b.done}>Continue history</button>
          <button className="btn" onClick={rewalk}>Walk history again</button>
        </div>
        <div className="frow" style={{ maxWidth: 560, marginTop: 12, gridTemplateColumns: '1fr 1fr auto' }}>
          <input type="date" value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} aria-label="From" />
          <input type="date" value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} aria-label="To" />
          <button className="btn" onClick={() => run('range', range)}>Sync this period</button>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Recent runs</h3><span className="sp" /><button className="icon-btn" title="Refresh" onClick={load}><Icon name="refresh" /></button></div>
        <div className="tbl"><table>
          <thead><tr><th>Started</th><th>Job</th><th>Period</th><th>Result</th><th className="num">Rows</th><th className="num">Took</th><th>Message</th></tr></thead>
          <tbody>
            {(st.runs || []).map((r) => (
              <tr key={r.id}><td>{clock(r.started_at)}</td><td>{JOB[r.job] || r.job}</td><td className="muted">{r.start_date === r.end_date ? r.start_date : `${r.start_date} → ${r.end_date}`}</td>
                <td><span className={'tag ' + (r.status === 'ok' ? '' : r.status === 'running' ? 'warn' : 'off')}>{r.status === 'ok' ? 'OK' : r.status === 'running' ? 'Running' : 'Failed'}</span></td>
                <td className="num">{((r.rows_grain || 0) + (r.rows_dim || 0)).toLocaleString()}</td><td className="num">{took(r)}</td><td className="muted">{r.error || ''}</td></tr>
            ))}
            {!(st.runs || []).length && <tr><td colSpan="7" className="empty">No runs yet.</td></tr>}
          </tbody>
        </table></div>
      </div>
    </>
  );
}
