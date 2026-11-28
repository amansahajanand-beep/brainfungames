import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth, useTheme, useToast } from '../context/providers.jsx';
import { Icon, Modal } from './ui.jsx';

function PasswordModal({ onClose }) {
  const toast = useToast();
  const [cur, setCur] = useState(''), [next, setNext] = useState(''), [err, setErr] = useState('');
  const save = async (e) => {
    e.preventDefault(); setErr('');
    try { await api('/me/password', { method: 'POST', body: { current: cur, next } }); onClose(); toast('Password updated'); } catch (x) { setErr(x.message); }
  };
  return (
    <Modal onClose={onClose}>
      <form onSubmit={save}>
        <h2>Change password</h2>
        <label className="fld">Current password<input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus /></label>
        <label className="fld">New password (min 8)<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
        <div className="err">{err}</div>
        <div className="head-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Update password</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Layout() {
  const { me, isAdmin, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const loc = useLocation(), navigate = useNavigate();
  const [open, setOpen] = useState(false), [pw, setPw] = useState(false);

  useEffect(() => { document.body.classList.toggle('nav-open', open); return () => document.body.classList.remove('nav-open'); }, [open]);
  useEffect(() => setOpen(false), [loc.pathname]);
  // links that arrive with a hash: Google's return (#oauth=...) and shared report links (#r=...)
  useEffect(() => {
    const h = window.location.hash;
    if (/^#oauth=/.test(h) && isAdmin) navigate('/admin/connections' + h, { replace: true });
    else if (/^#r=/.test(h)) navigate('/reports' + h, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = [['/', 'Overview', 'grid', true], ['/reports', 'Reports', 'file', false]];
  if (isAdmin) items.push(['/admin', 'Admin', 'shield', false]); else if (me.canManageUsers) items.push(['/team', 'My team', 'users', false]);
  const roleLabel = isAdmin ? 'Administrator' : me.user.role === 'member' ? 'Team member' : 'Sub-admin';

  return (
    <div className="app">
      <div className="backdrop" onClick={() => setOpen(false)} />
      <aside className="sidebar">
        <div className="sb-top"><div className="logo-mark" /><div><div className="sb-title">AdSense Hub</div><div className={'sb-sub ' + (me.mode === 'live' ? '' : 'demo')}>{me.mode === 'live' ? 'Live data' : 'Demo data'}</div></div></div>
        <nav className="sb-nav">
          {items.map(([to, label, icon, end]) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => 'nav-btn' + (isActive ? ' active' : '')}><Icon name={icon} /><span>{label}</span></NavLink>
          ))}
        </nav>
        <div className="sb-foot">
          <button className="nav-btn" onClick={toggle}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /><span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span></button>
          <div className="usercard"><div className="avatar">{(me.user.name || '?').trim().charAt(0).toUpperCase()}</div><div className="u-meta"><div className="u-name">{me.user.name}</div><div className="u-role">{roleLabel}</div></div></div>
          <div className="two-btn"><button className="btn small" onClick={() => setPw(true)}>Password</button><button className="btn small" onClick={logout}>Sign out</button></div>
        </div>
      </aside>
      <div className="content">
        <div className="mobile-bar"><button className="icon-btn" aria-label="Menu" onClick={() => setOpen(true)}><Icon name="menu" /></button><b>AdSense Hub</b></div>
        <main><Outlet /></main>
      </div>
      {pw && <PasswordModal onClose={() => setPw(false)} />}
    </div>
  );
}
