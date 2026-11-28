import { NavLink, Outlet } from 'react-router-dom';

const TABS = [['users', 'Sub-admins'], ['connections', 'Connections'], ['sync', 'Data sync'], ['activity', 'Activity']];

export default function AdminLayout() {
  return (
    <>
      <div className="admin-head">
        <div><h1 className="page-title">Admin</h1><div className="page-sub">Add sub-admins, connect Google AdSense, keep the data in sync and review activity.</div></div>
        <div className="tabs" role="tablist" aria-label="Admin sections">
          {TABS.map(([to, label]) => <NavLink key={to} to={to} role="tab" className={({ isActive }) => 'tab' + (isActive ? ' on' : '')}>{label}</NavLink>)}
        </div>
      </div>
      <Outlet />
    </>
  );
}
