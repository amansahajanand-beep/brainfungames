// Google OAuth 2.0 (web flow, PKCE) + AdSense account helpers. Credentials come from the in-app Connections page
// (stored encrypted); the old .env variables still work as a fallback when nothing is configured in the app.
const crypto = require('crypto');
const store = require('./store');

const SERVICE_SCOPES = {
  adsense: 'https://www.googleapis.com/auth/adsense.readonly',
  admob: 'https://www.googleapis.com/auth/admob.readonly',
  admanager: 'https://www.googleapis.com/auth/admanager',
  ads: 'https://www.googleapis.com/auth/adwords',
  firebase: 'https://www.googleapis.com/auth/analytics.readonly',
};
const SERVICES = ['admob', 'admanager', 'ads', 'firebase'];
const scopeFor = (services = []) => [SERVICE_SCOPES.adsense, ...services.filter((s) => SERVICES.includes(s)).map((s) => SERVICE_SCOPES[s]), 'openid', 'email'].join(' ');
const cfg = () => store.settings.get().google || {};

function creds() {
  const s = cfg(), e = process.env;
  return {
    clientId: e.GOOGLE_CLIENT_ID || '', clientSecret: e.GOOGLE_CLIENT_SECRET || '', // OAuth client: always from .env
    refreshToken: store.unseal(s.refreshToken) || e.GOOGLE_REFRESH_TOKEN || '', account: s.account || e.ADSENSE_ACCOUNT || '',
  };
}
const hasCreds = () => { const c = creds(); return !!(c.clientId && c.clientSecret); };
const isConnected = () => !!creds().refreshToken;
const isLive = () => { const c = creds(); return !!(c.clientId && c.clientSecret && c.refreshToken && c.account) && !cfg().useDemo; };

let tok = { v: null, exp: 0, for: '' };
const resetToken = () => { tok = { v: null, exp: 0, for: '' }; };
async function accessToken() {
  const c = creds();
  if (!c.refreshToken) throw new Error('Google account is not connected');
  if (tok.v && tok.for === c.refreshToken && tok.exp > Date.now() + 60000) return tok.v;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken, grant_type: 'refresh_token' }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error === 'invalid_grant' ? 'Google access expired or was revoked. Reconnect your Google account in Connections.' : 'Google OAuth failed: ' + (j.error_description || j.error));
  tok = { v: j.access_token, exp: Date.now() + j.expires_in * 1000, for: c.refreshToken };
  return tok.v;
}

// ---- authorization-code flow
const pending = new Map(); // state -> { uid, verifier, redirect, exp }
function begin(redirect, uid, services = []) {
  const c = creds();
  if (!c.clientId || !c.clientSecret) throw Object.assign(new Error('Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the .env file, then restart the server'), { status: 400 });
  for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k);
  const state = crypto.randomBytes(24).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
  pending.set(state, { uid, verifier, redirect, exp: Date.now() + 10 * 60000 });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: c.clientId, redirect_uri: redirect, response_type: 'code', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false',
    scope: scopeFor(services), state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  });
}
async function finish(state, code) {
  const st = pending.get(state); pending.delete(state);
  if (!st || st.exp < Date.now()) throw new Error('The sign-in link expired. Please start the connection again.');
  const c = creds();
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: st.redirect, grant_type: 'authorization_code', code_verifier: st.verifier }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || 'Google rejected the sign-in');
  if (!j.refresh_token) throw new Error('Google did not return offline access. Remove this app at myaccount.google.com/permissions, then connect again.');
  let email = '';
  try { email = JSON.parse(Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString()).email || ''; } catch { /* optional */ }
  store.settings.set('google', { ...cfg(), refreshToken: store.seal(j.refresh_token), email, connectedAt: new Date().toISOString(), scopes: j.scope || '', account: '', accountName: '', useDemo: false });
  resetToken();
  return st.uid;
}

// ---- AdSense account helpers
async function gget(url) {
  const r = await fetch(url, { headers: { authorization: 'Bearer ' + (await accessToken()) } });
  const j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || r.statusText);
  return j;
}
async function listAccounts() {
  const j = await gget('https://adsense.googleapis.com/v2/accounts?pageSize=50');
  return (j.accounts || []).map((a) => ({ id: a.name.replace('accounts/', ''), name: a.displayName || a.name.replace('accounts/', ''), state: a.state || '' }));
}
let siteCache = { k: '', t: 0, v: [] };
async function listSites() {
  const c = creds(), k = c.account + '|' + c.refreshToken;
  if (siteCache.k === k && Date.now() - siteCache.t < 10 * 60000) return siteCache.v;
  const out = []; let pageToken = '';
  for (let i = 0; i < 10; i++) {
    const j = await gget(`https://adsense.googleapis.com/v2/accounts/${c.account.replace(/^accounts\//, '')}/sites?pageSize=100${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
    (j.sites || []).forEach((s) => s.domain && out.push(s.domain));
    if (!j.nextPageToken) break; pageToken = j.nextPageToken;
  }
  siteCache = { k, t: Date.now(), v: [...new Set(out)].sort() };
  return siteCache.v;
}
async function disconnect() {
  const rt = creds().refreshToken;
  if (rt) { try { await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rt }) }); } catch { /* best effort */ } }
  const s = cfg(); store.settings.set('google', { useDemo: s.useDemo, services: Object.fromEntries(Object.entries(s.services || {}).map(([k, v]) => [k, { ...v, enabled: false }])) });
  resetToken(); siteCache = { k: '', t: 0, v: [] };
}
// generic authenticated JSON call used by the finance sources
async function gfetch(url, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(url, { method, headers: { authorization: 'Bearer ' + (await accessToken()), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error((j && j.error && (j.error.message || j.error)) || r.statusText || 'Request failed');
  return j;
}

// ---- per-service setup (AdMob, Ad Manager, Google Ads, Firebase/GA4)
const granted = () => new Set(String(cfg().scopes || '').split(' ').filter(Boolean));
const svcCfg = (n) => (cfg().services || {})[n] || {};
const adsDevToken = () => process.env.GOOGLE_ADS_DEVELOPER_TOKEN || '';
function serviceStatus() {
  const c = creds(), out = {};
  for (const n of SERVICES) {
    const s = svcCfg(n), authorized = granted().has(SERVICE_SCOPES[n]);
    const configured = n === 'admob' ? !!s.account : n === 'admanager' ? !!s.network : n === 'ads' ? !!(s.customerId && adsDevToken()) : true;
    out[n] = { authorized, configured, enabled: !!s.enabled, live: !!(c.clientId && c.clientSecret && c.refreshToken && authorized && configured && s.enabled),
      account: s.account || s.network || s.customerId || '', loginCustomerId: s.loginCustomerId || '', needsDeveloperToken: n === 'ads' && !adsDevToken() };
  }
  return out;
}
const serviceLive = (n) => !!serviceStatus()[n].live;
function setService(n, patch) {
  if (!SERVICES.includes(n)) throw Object.assign(new Error('Unknown service'), { status: 400 });
  const all = { ...(cfg().services || {}) }; all[n] = { ...(all[n] || {}), ...patch };
  store.settings.set('google', { ...cfg(), services: all });
}
async function listAdmobAccounts() { const j = await gfetch('https://admob.googleapis.com/v1/accounts'); return (j.account || j.accounts || []).map((a) => ({ id: a.publisherId || String(a.name).replace('accounts/', ''), name: a.publisherId || a.name })); }
async function listAdManagerNetworks() { const j = await gfetch('https://admanager.googleapis.com/v1/networks'); return (j.networks || []).map((n) => ({ id: String(n.networkCode || n.name.replace('networks/', '')), name: n.displayName || n.networkCode })); }
async function listGa4Properties() {
  const j = await gfetch('https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200');
  return (j.accountSummaries || []).flatMap((a) => (a.propertySummaries || []).map((p) => ({ id: String(p.property).replace('properties/', ''), name: (p.displayName || p.property) + ' (' + (a.displayName || 'account') + ')' })));
}

function status() {
  const s = cfg(), c = creds();
  return { hasCredentials: hasCreds(), clientId: c.clientId, connected: isConnected(), email: s.email || '', connectedAt: s.connectedAt || null,
    account: c.account, accountName: s.accountName || '', useDemo: !!s.useDemo, live: isLive(), services: serviceStatus(), hasDeveloperToken: !!adsDevToken() };
}
function setAccount(id, name) { store.settings.set('google', { ...cfg(), account: id, accountName: name || '' }); siteCache = { k: '', t: 0, v: [] }; }
function setUseDemo(v) { store.settings.set('google', { ...cfg(), useDemo: !!v }); }

module.exports = { SERVICES, SERVICE_SCOPES, gfetch, serviceStatus, serviceLive, setService, listAdmobAccounts, listAdManagerNetworks, listGa4Properties, adsDevToken, creds, isLive, isConnected, hasCreds, accessToken, begin, finish, listAccounts, listSites, disconnect, status, setAccount, setUseDemo, resetToken };
