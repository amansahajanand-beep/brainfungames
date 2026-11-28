// Tiny fetch wrapper: adds the bearer token, throws Error(message) on failure and reports 401s.
let token = '';
try { token = sessionStorage.getItem('tok') || ''; } catch { /* storage unavailable */ }
let onUnauthorized = () => {};

export const hasToken = () => !!token;
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };
export function setToken(t) {
  token = t || '';
  try { if (t) sessionStorage.setItem('tok', t); else sessionStorage.removeItem('tok'); } catch { /* ignore */ }
}

export async function api(path, { method, body } = {}) {
  const r = await fetch('/api' + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {};
  try { j = await r.json(); } catch { /* empty body */ }
  if (r.status === 401 && path !== '/login') onUnauthorized();
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
