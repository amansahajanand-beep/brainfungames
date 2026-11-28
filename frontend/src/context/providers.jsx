import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, hasToken, setToken, setUnauthorizedHandler } from '../lib/api.js';
import { Modal } from '../components/ui.jsx';

/* ---------------- theme (dark by default) ---------------- */
const ThemeCtx = createContext(null);
export const useTheme = () => useContext(ThemeCtx);
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => { try { const t = localStorage.getItem('theme'); return t === 'light' || t === 'dark' ? t : 'dark'; } catch { return 'dark'; } });
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('theme', theme); } catch { /* ignore */ } }, [theme]);
  const value = useMemo(() => ({ theme, toggle: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }), [theme]);
  return <ThemeCtx.Provider value={value}>{children}</ThemeCtx.Provider>;
}

/* ---------------- toast ---------------- */
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [msg, setMsg] = useState(''); const timer = useRef();
  const toast = useCallback((m) => { setMsg(m); clearTimeout(timer.current); timer.current = setTimeout(() => setMsg(''), 2600); }, []);
  return <ToastCtx.Provider value={toast}>{children}{msg && <div className="toast" role="status">{msg}</div>}</ToastCtx.Provider>;
}

/* ---------------- confirm dialog: const ok = await confirm({ title, message, yes }) ---------------- */
const ConfirmCtx = createContext(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);
export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setState({ ...opts, resolve })), []);
  const close = (ok) => { state.resolve(ok); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {state && (
        <Modal onClose={() => close(false)}>
          <h2>{state.title}</h2><p className="muted" style={{ marginBottom: 18 }}>{state.message}</p>
          <div className="head-actions" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => close(false)}>Cancel</button>
            <button className="btn primary" onClick={() => close(true)}>{state.yes || 'Confirm'}</button>
          </div>
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}

/* ---------------- auth ---------------- */
const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);
export function AuthProvider({ children }) {
  const [me, setMe] = useState(null);
  const [status, setStatus] = useState(hasToken() ? 'loading' : 'anon');
  const logout = useCallback(() => { setToken(''); setMe(null); setStatus('anon'); }, []);
  const refreshMe = useCallback(async () => { const m = await api('/me'); setMe(m); setStatus('ready'); return m; }, []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (hasToken()) refreshMe().catch(logout);
  }, [logout, refreshMe]);
  const login = useCallback(async (username, password) => {
    const j = await api('/login', { method: 'POST', body: { username, password } });
    setToken(j.token); await refreshMe();
  }, [refreshMe]);
  const value = useMemo(() => ({ me, status, login, logout, refreshMe, isAdmin: !!me && me.user.role === 'admin' }), [me, status, login, logout, refreshMe]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
