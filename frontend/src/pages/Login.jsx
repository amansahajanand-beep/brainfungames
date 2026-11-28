import { useState } from 'react';
import { useAuth } from '../context/providers.jsx';

export default function Login() {
  const { login } = useAuth();
  const [username, setUsername] = useState(''), [password, setPassword] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await login(username, password); } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="login">
      <div className="login-hero">
        <div className="logo-mark big" />
        <h1>AdSense Hub</h1>
        <p>Every site, every filter, one dashboard. Give each teammate exactly the data they should see.</p>
        <ul>
          <li>Full AdSense filter &amp; metric catalogue</li>
          <li>Admin &rarr; sub-admin access control</li>
          <li>Compare periods, save views, export CSV</li>
        </ul>
      </div>
      <form className="login-card" onSubmit={submit}>
        <h2>Welcome back</h2>
        <p className="muted">Sign in to your dashboard</p>
        <label className="fld">Username<input name="username" autoComplete="username" required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label className="fld">Password<input name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <div className="err">{err}</div>
        <button className="btn primary lg" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
