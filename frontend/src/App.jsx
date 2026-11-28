import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/providers.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Overview from './pages/Overview.jsx';
import Reports from './pages/Reports.jsx';
import Users from './pages/Users.jsx';
import Connections from './pages/Connections.jsx';
import Activity from './pages/Activity.jsx';
import AdminLayout from './pages/AdminLayout.jsx';
import SyncStatus from './pages/SyncStatus.jsx';

function Protected({ children }) {
  const { status } = useAuth();
  if (status === 'loading') return <div className="splash"><div className="logo-mark" /></div>;
  if (status === 'anon') return <Login />;
  return children;
}
const AdminOnly = ({ children }) => (useAuth().isAdmin ? children : <Navigate to="/" replace />);
const TeamOnly = ({ children }) => { const { me, isAdmin } = useAuth(); return !isAdmin && me.canManageUsers ? children : <Navigate to="/" replace />; };

export default function App() {
  return (
    <Routes>
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<Overview />} />
        <Route path="reports" element={<Reports />} />
        <Route path="team" element={<TeamOnly><Users team /></TeamOnly>} />
        <Route path="admin" element={<AdminOnly><AdminLayout /></AdminOnly>}>
          <Route index element={<Navigate to="users" replace />} />
          <Route path="users" element={<Users />} />
          <Route path="connections" element={<Connections />} />
          <Route path="sync" element={<SyncStatus />} />
          <Route path="activity" element={<Activity />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
