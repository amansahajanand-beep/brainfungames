import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, useConfirm, useToast } from '../context/providers.jsx';
import { Icon } from '../components/ui.jsx';
import UserForm from './UserForm.jsx';

const count = (x, tot) => (x === '*' ? 'All' : `${(x || []).length}${tot ? '/' + tot : ''}`);

// Admin: sub-admins (with their team members nested). Manager ("My team"): only their own team members.
export default function Users({ team }) {
  const { me, isAdmin } = useAuth(); const toast = useToast(), confirm = useConfirm();
  const [data, setData] = useState(null), [err, setErr] = useState(''), [form, setForm] = useState(undefined); // undefined = closed, null = new, object = edit
  const load = useCallback(async () => { try { setData(await api('/users')); setErr(''); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="errbox">{err}</div>;
  if (!data) return <div className="skeleton" style={{ height: 200 }} />;

  const { users, limit } = data, admin = isAdmin;
  const totM = (admin ? me.allMetrics : me.metrics).length, totD = (admin ? me.allDimensions : me.dimensions).length;
  const subs = users.filter((u) => u.role !== 'admin'), order = [];
  if (admin) subs.filter((u) => u.role === 'subadmin').forEach((s) => { order.push(s); subs.filter((m) => m.createdBy === s.id && m.role === 'member').forEach((m) => order.push(m)); });
  else order.push(...subs);
  const noun = admin ? 'sub-admin' : 'team member', full = !admin && limit != null && users.length >= limit;

  const toggle = async (u) => {
    const go = async () => { try { await api('/users/' + u.id, { method: 'PATCH', body: { active: !u.active } }); toast(u.active ? 'Access disabled' : 'Access restored'); load(); } catch (e) { toast(e.message); } };
    if (!u.active) return go();
    if (await confirm({ title: 'Disable ' + u.name + '?', message: (u.teamSize ? `Their ${u.teamSize} team member(s) will lose access too. ` : '') + 'They will be signed out and unable to log in until you enable them again.', yes: 'Disable' })) go();
  };
  const remove = async (u) => {
    if (!(await confirm({ title: 'Delete ' + u.name + '?', message: (u.teamSize ? `This also deletes their ${u.teamSize} team member(s). ` : '') + 'This permanently removes the account. This cannot be undone.', yes: 'Delete' }))) return;
    try { await api('/users/' + u.id, { method: 'DELETE' }); toast('Deleted'); load(); } catch (e) { toast(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{admin ? 'Sub-admins' : 'My team'}</h1>
          <div className="page-sub">{admin ? 'Create sub-admins, choose which sites, data and filters they can access, and whether they can add their own team.' : `Add people to your team and give each one access to specific sites. You can only share what you can see yourself. Seats used: ${users.length} of ${limit}.`}</div>
        </div>
        <div className="head-actions"><button className="btn primary" disabled={full} title={full ? 'Your team is full' : undefined} onClick={() => setForm(null)}><Icon name="plus" sm /> New {noun}</button></div>
      </div>
      <div className="card"><div className="tbl"><table>
        <thead><tr><th>Name</th><th>Username</th><th>Status</th>{admin && <th>Role</th>}<th>Metrics</th><th>Dimensions</th><th>Sites</th><th>Limits</th><th>Last login</th><th /></tr></thead>
        <tbody>
          {order.map((u) => {
            const p = u.permissions || {}, mem = u.role === 'member';
            return (
              <tr key={u.id}>
                <td>{mem && admin && <span className="muted">↳ </span>}<b>{u.name}</b></td><td>{u.username}</td>
                <td><span className={'tag ' + (u.active ? '' : 'off')}>{u.active ? 'Active' : 'Disabled'}</span></td>
                {admin && <td>{mem ? <span className="tag grey">Team member of {u.createdByName || '?'}</span>
                  : <><span className="tag blue">Sub-admin</span>{p.canManageUsers && <> <span className="tag" title={`Can add up to ${p.maxUsers || 10} team members`}>Manages team{u.teamSize ? ' · ' + u.teamSize : ''}</span></>}</>}</td>}
                <td>{count(p.metrics, totM)}</td><td>{count(p.dimensions, totD)}</td><td>{count(p.sites)}</td>
                <td className="muted">{p.maxDays ? p.maxDays + 'd ' : ''}{p.canExport ? 'export' : ''}{!p.maxDays && !p.canExport ? '–' : ''}</td>
                <td className="muted">{u.lastLogin ? new Date(u.lastLogin).toLocaleString() : 'never'}</td>
                <td><button className="btn small" onClick={() => setForm(u)}>Edit</button> <button className="btn small" onClick={() => toggle(u)}>{u.active ? 'Disable' : 'Enable'}</button> <button className="btn small danger" onClick={() => remove(u)}>Delete</button></td>
              </tr>
            );
          })}
          {!order.length && <tr><td colSpan={admin ? 10 : 9} className="empty">{admin ? 'No sub-admins yet. Create one and choose what they can see.' : 'Your team is empty. Add someone and pick the sites they can manage.'}</td></tr>}
        </tbody>
      </table></div></div>
      {form !== undefined && <UserForm user={form} onClose={() => setForm(undefined)} onSaved={() => { setForm(undefined); load(); }} />}
    </>
  );
}
