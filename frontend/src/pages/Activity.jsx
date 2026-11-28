import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

export default function Activity() {
  const [events, setEvents] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api('/audit').then((r) => setEvents(r.events)).catch((e) => setErr(e.message)); }, []);
  if (err) return <div className="errbox">{err}</div>;
  if (!events) return <div className="skeleton" style={{ height: 240 }} />;
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Activity</h1><div className="page-sub">Recent sign-ins, reports and account changes.</div></div></div>
      <div className="card"><div className="tbl"><table>
        <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Detail</th></tr></thead>
        <tbody>{events.map((e, i) => (
          <tr key={i}><td>{new Date(e.t).toLocaleString()}</td><td>{e.user}</td><td><span className="tag">{e.action}</span></td><td className="muted">{JSON.stringify(e.detail)}</td></tr>
        ))}</tbody>
      </table></div></div>
    </>
  );
}
