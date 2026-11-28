import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, useToast } from '../context/providers.jsx';
import { groupBy } from '../lib/format.js';
import { Modal } from '../components/ui.jsx';

const E = ['ESTIMATED_EARNINGS', 'PAGE_VIEWS_RPM', 'IMPRESSIONS_RPM', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'COST_PER_CLICK'];
const T = ['PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS', 'IMPRESSIONS_CTR', 'AD_REQUESTS', 'AD_REQUESTS_COVERAGE', 'PAGE_VIEWS_RPM'];

function CheckList({ groups, selected, all, onToggle }) {
  return (
    <div className="scroll">
      {groups.map(([g, list]) => (
        <div key={g}>
          <div className="dd-group">{g}</div>
          {list.map((x) => (
            <label className="opt" key={x.id}>
              <input type="checkbox" disabled={all} checked={all || selected.includes(x.id)} onChange={() => onToggle(x.id)} /> {x.label}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}
const toggleIn = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

// Create / edit a sub-admin (admin) or a team member (manager). A manager only sees what they hold themselves;
// the server enforces the same limits, this just keeps the choices honest.
export default function UserForm({ user, onClose, onSaved }) {
  const { me, isAdmin: admin } = useAuth(); const toast = useToast();
  const eff = me.effective, noun = admin ? 'sub-admin' : 'team member';
  const srcM = admin ? me.allMetrics : me.metrics, srcD = admin ? me.allDimensions : me.dimensions;
  const canAllM = admin || eff.metrics === '*', canAllD = admin || eff.dimensions === '*', canAllS = admin || eff.sites === '*';
  const teamSection = admin && (!user || user.role === 'subadmin');
  const p = user ? user.permissions : { metrics: [], dimensions: [], sites: [], maxDays: admin ? null : eff.maxDays, canExport: false, canManageUsers: false, maxUsers: 10 };

  const [name, setName] = useState(user ? user.name : ''), [username, setUsername] = useState(user ? user.username : ''), [password, setPassword] = useState('');
  const [allM, setAllM] = useState(p.metrics === '*'), [metrics, setMetrics] = useState(p.metrics === '*' ? [] : p.metrics);
  const [allD, setAllD] = useState(p.dimensions === '*'), [dims, setDims] = useState(p.dimensions === '*' ? [] : p.dimensions);
  const [allS, setAllS] = useState(p.sites === '*'), [sites, setSites] = useState(p.sites === '*' ? [] : p.sites), [extra, setExtra] = useState('');
  const [maxDays, setMaxDays] = useState(p.maxDays || ''), [canExport, setCanExport] = useState(!!p.canExport);
  const [mgr, setMgr] = useState(!!p.canManageUsers), [maxUsers, setMaxUsers] = useState(p.maxUsers || 10);
  const [siteVals, setSiteVals] = useState([]), [tpl, setTpl] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);

  useEffect(() => { api('/sites').then((r) => setSiteVals(r.sites)).catch(() => {}); }, []);
  const allSites = useMemo(() => [...new Set([...siteVals, ...(p.sites === '*' ? [] : p.sites)])], [siteVals, p.sites]);
  const mGroups = useMemo(() => Object.entries(groupBy(srcM.map((m) => ({ ...m, group: 'Metrics' })))), [srcM]);
  const dGroups = useMemo(() => Object.entries(groupBy(srcD)), [srcD]);
  const extraList = admin ? extra.split(',').map((s) => s.trim()).filter(Boolean) : [];
  const nSites = allS ? 1 : sites.length + extraList.length;

  const applyTemplate = (key) => {
    const D1 = ['DATE', 'WEEK', 'MONTH', me.scopeDimension, 'COUNTRY_NAME'], D2 = [...D1, 'PLATFORM_TYPE_NAME', 'AD_UNIT_NAME', 'AD_FORMAT_NAME', 'PRODUCT_NAME', 'CUSTOM_CHANNEL_NAME'];
    const setM = (ids) => { if (ids === '*') { if (canAllM) { setAllM(true); setMetrics([]); } else { setAllM(false); setMetrics(srcM.map((m) => m.id)); } } else { setAllM(false); setMetrics(ids.filter((i) => srcM.some((m) => m.id === i))); } };
    const setD = (ids) => { if (ids === '*') { if (canAllD) { setAllD(true); setDims([]); } else { setAllD(false); setDims(srcD.map((d) => d.id)); } } else { setAllD(false); setDims(ids.filter((i) => srcD.some((d) => d.id === i))); } };
    const exp = (v) => { if (admin || eff.canExport) setCanExport(v); };
    if (key === 'earnings') { setM(E); setD(D1); exp(false); }
    if (key === 'traffic') { setM(T); setD(D2); exp(true); }
    if (key === 'full') { setM('*'); setD('*'); exp(true); }
    setTpl(key);
  };

  const save = async () => {
    setErr(''); setBusy(true);
    const permissions = { metrics: allM ? '*' : metrics, dimensions: allD ? '*' : dims, sites: allS ? '*' : [...new Set([...sites, ...extraList])], maxDays: parseInt(maxDays, 10) || null, canExport };
    if (teamSection) { permissions.canManageUsers = mgr; permissions.maxUsers = parseInt(maxUsers, 10) || 10; }
    try {
      if (user) await api('/users/' + user.id, { method: 'PATCH', body: { name, permissions, ...(password ? { password } : {}) } });
      else await api('/users', { method: 'POST', body: { name, username, password, permissions } });
      toast('Saved'); onSaved();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal onClose={onClose}>
      <h2>{user ? 'Edit' : 'New'} {noun}</h2>
      <div className="two">
        <label className="fld">Full name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="fld">Username<input value={username} disabled={!!user} onChange={(e) => setUsername(e.target.value)} /></label>
      </div>
      <label className="fld">{user ? 'New password (leave blank to keep)' : 'Password (min 8)'}<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>

      <div className="sec-h">Sites they can manage</div>
      {canAllS ? <label className="opt"><input type="checkbox" checked={allS} onChange={(e) => setAllS(e.target.checked)} /> <b>All sites</b></label>
        : <div className="note" style={{ marginBottom: 6 }}>You can only choose from the sites you have access to.</div>}
      <div className="scroll">
        {allSites.map((s) => (
          <label className="opt" key={s}><input type="checkbox" disabled={allS} checked={allS || sites.includes(s)} onChange={() => setSites(toggleIn(sites, s))} /> {s}</label>
        ))}
        {!allSites.length && <div className="note">No sites found yet.</div>}
      </div>
      {admin && <label className="fld">Other sites (comma separated)<input placeholder="example.com, other.com" value={extra} onChange={(e) => setExtra(e.target.value)} /></label>}

      <div className="sec-h">Quick start: pick a role, then fine-tune below</div>
      <div className="tpls">
        <button type="button" className={'tpl' + (tpl === 'earnings' ? ' on' : '')} onClick={() => applyTemplate('earnings')}><b>Earnings viewer</b><span>Revenue and RPM by date, site and country</span></button>
        <button type="button" className={'tpl' + (tpl === 'traffic' ? ' on' : '')} onClick={() => applyTemplate('traffic')}><b>Traffic analyst</b><span>Page views, impressions, clicks and CTR with all breakdowns</span></button>
        <button type="button" className={'tpl' + (tpl === 'full' ? ' on' : '')} onClick={() => applyTemplate('full')}><b>Everything I can see</b><span>{admin ? 'Every metric and filter' : 'All the metrics and filters you have'}, limited to the sites chosen</span></button>
      </div>

      <div className="sec-h">Metrics they can see</div>
      {canAllM && <label className="opt"><input type="checkbox" checked={allM} onChange={(e) => setAllM(e.target.checked)} /> <b>All metrics</b></label>}
      <CheckList groups={mGroups} selected={metrics} all={allM} onToggle={(id) => setMetrics(toggleIn(metrics, id))} />
      <div className="sec-h">Dimensions &amp; filters they can use</div>
      {canAllD && <label className="opt"><input type="checkbox" checked={allD} onChange={(e) => setAllD(e.target.checked)} /> <b>All dimensions</b></label>}
      <CheckList groups={dGroups} selected={dims} all={allD} onToggle={(id) => setDims(toggleIn(dims, id))} />

      <div className="two">
        <label className="fld">Max days per report {!admin && eff.maxDays ? `(up to ${eff.maxDays})` : '(blank = unlimited)'}
          <input type="number" min="1" max={!admin && eff.maxDays ? eff.maxDays : undefined} required={!admin && !!eff.maxDays} value={maxDays} onChange={(e) => setMaxDays(e.target.value)} /></label>
        <label className="opt" style={{ marginTop: 18 }}><input type="checkbox" checked={canExport} disabled={!admin && !eff.canExport} onChange={(e) => setCanExport(e.target.checked)} /> Can export CSV / Excel</label>
      </div>

      {teamSection && (
        <>
          <div className="sec-h">Team management</div>
          <label className="opt"><input type="checkbox" checked={mgr} onChange={(e) => setMgr(e.target.checked)} /> <b>Can add their own team members</b></label>
          <div className="note" style={{ margin: '2px 0 8px 25px' }}>They can only share the sites, metrics and filters they have themselves. If you reduce their access, their team is reduced too.</div>
          <label className="fld" style={{ maxWidth: 240 }}>Max team size<input type="number" min="1" max="500" value={maxUsers} onChange={(e) => setMaxUsers(e.target.value)} /></label>
        </>
      )}

      <div className="note permsum" style={nSites ? undefined : { background: 'var(--warning-soft)', color: 'var(--warning)' }}>
        {nSites ? `This person will see ${allM ? 'all' : metrics.length} metric(s) and ${allD ? 'all' : dims.length} dimension(s) for ${allS ? 'all sites' : nSites + ' site(s)'}.`
          : '⚠ No sites selected: this person will not see any data until you pick at least one site.'}
      </div>
      <div className="err">{err}</div>
      <div className="head-actions" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={save}>{user ? 'Save changes' : 'Create ' + noun}</button>
      </div>
    </Modal>
  );
}
