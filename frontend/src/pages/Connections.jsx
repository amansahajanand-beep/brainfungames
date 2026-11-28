import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth, useConfirm, useToast } from '../context/providers.jsx';
import { fmt } from '../lib/format.js';
import { Icon } from '../components/ui.jsx';

function Step({ n, title, done, children }) {
  return <div className={'cn-step' + (done ? ' done' : '')}><div className="cn-num">{done ? '✓' : n}</div><div className="cn-main"><h3>{title}</h3>{children}</div></div>;
}

// the return trip from Google arrives as /#oauth=ok|error&msg=... (read once, then removed from the address bar)
function readReturnHash() {
  const m = /^#oauth=(ok|error)(?:&(.*))?$/.exec(window.location.hash); if (!m) return null;
  const p = new URLSearchParams(m[2] || '');
  history.replaceState(null, '', window.location.pathname + window.location.search);
  return m[1] === 'ok' ? { ok: true, text: p.get('next') === 'choose' ? 'Google account connected. Now choose which AdSense account to use.' : 'Google account connected.' }
    : { ok: false, text: 'Google connection failed: ' + (p.get('msg') || 'unknown error') };
}

export default function Connections() {
  const { refreshMe } = useAuth(); const toast = useToast(), confirm = useConfirm();
  const [st, setSt] = useState(null), [accounts, setAccounts] = useState(null), [banner, setBanner] = useState(() => readReturnHash());
  const [acct, setAcct] = useState(''), [busy, setBusy] = useState(''), [result, setResult] = useState(null), [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const s = await api('/integration'); setSt(s); setAcct(s.account || '');
      if (s.connected) { try { setAccounts((await api('/integration/accounts')).accounts); } catch (e) { setAccounts(null); setBanner((b) => b || { ok: false, text: e.message }); } } else setAccounts(null);
    } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="errbox">{err}</div>;
  if (!st) return <div className="skeleton" style={{ height: 260 }} />;

  const run = (name, fn) => async () => { setBusy(name); try { await fn(); } catch (e) { toast(e.message); } finally { setBusy(''); } };
  const connect = run('connect', async () => { const { url } = await api('/integration/connect', { method: 'POST', body: {} }); window.location.href = url; });
  const chooseAccount = run('account', async () => {
    if (!acct) return toast('Choose an account');
    await api('/integration/account', { method: 'POST', body: { account: acct } }); toast('AdSense account selected'); await refreshMe(); await load();
  });
  const test = run('test', async () => {
    setResult({ text: 'Testing…' });
    try { const r = await api('/integration/test', { method: 'POST', body: {} }); setResult({ ok: true, r }); } catch (e) { setResult({ ok: false, text: e.message }); }
  });
  const mode = run('mode', async () => {
    await api('/integration/mode', { method: 'POST', body: { useDemo: st.live } }); await refreshMe(); toast(st.live ? 'Now showing demo data' : 'Now showing live data'); await load();
  });
  const disconnect = async () => {
    if (!(await confirm({ title: 'Disconnect Google?', message: 'Access for this app is revoked at Google and the dashboard goes back to demo data. Your users and their permissions are kept.', yes: 'Disconnect' }))) return;
    try { await api('/integration/disconnect', { method: 'POST', body: {} }); await refreshMe(); toast('Disconnected'); await load(); } catch (e) { toast(e.message); }
  };

  const pill = st.live ? <span className="tag">Live data</span> : st.connected && st.account ? <span className="tag grey">Connected · showing demo data</span> : <span className="tag warn">Demo data · not connected</span>;
  const acctName = (accounts || []).find((a) => a.id === st.account);
  const ready = st.connected && st.account;

  return (
    <>
      <div className="page-head"><div><h1 className="page-title">Connections</h1><div className="page-sub">Connect your Google AdSense account so every report uses your real earnings.</div></div><div className="head-actions">{pill}</div></div>
      {!st.hasCredentials && <div className="errbox" style={{ marginBottom: 14 }}>Google sign-in is not set up on the server yet. Ask whoever manages the server to configure it.</div>}
      {banner && <div className={banner.ok ? 'okbox' : 'errbox'} style={{ marginBottom: 14 }}>{banner.text}</div>}
      <div className="card cn">
        <Step n={1} title="Connect your Google account" done={st.connected}>
          <p className="muted">{st.connected
            ? <>Connected{st.email && <> as <b>{st.email}</b></>}{st.connectedAt && ` on ${new Date(st.connectedAt).toLocaleDateString()}`}. The dashboard only has <b>read-only</b> access to AdSense reports.</>
            : <>You’ll be sent to Google to approve <b>read-only</b> access to your AdSense reports, then brought back here.</>}</p>
          <button className={'btn' + (st.connected ? '' : ' primary')} disabled={!st.hasCredentials || busy === 'connect'} title={st.hasCredentials ? undefined : 'Add the OAuth client to .env first'} onClick={connect}><Icon name="plug" sm /> {st.connected ? 'Reconnect' : 'Connect with Google'}</button>
        </Step>
        <Step n={2} title="Choose the AdSense account" done={!!st.account}>
          {!st.connected ? <p className="muted">Connect your Google account first.</p>
            : accounts === null ? <p className="muted">Could not load your AdSense accounts. Check that the AdSense Management API is enabled, then try again.</p>
              : !accounts.length ? <p className="muted">This Google user has no AdSense account.</p>
                : (
                  <div className="frow2">
                    <select value={acct} onChange={(e) => setAcct(e.target.value)}>
                      {!st.account && <option value="">Select an account…</option>}
                      {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}
                    </select>
                    <button className="btn primary" disabled={busy === 'account'} onClick={chooseAccount}>Use this account</button>
                  </div>
                )}
        </Step>
        <Step n={3} title="Go live" done={st.live}>
          <p className="muted">{st.live ? <>Reports now use live data from <b>{(acctName && acctName.name) || st.accountName || st.account}</b>.</>
            : ready ? 'Connected, but the dashboard is currently showing demo data.' : 'Finish the steps above to switch from demo data to your real AdSense data.'}</p>
          <div className="head-actions">
            <button className="btn" disabled={!ready || busy === 'test'} onClick={test}>Test connection</button>
            {ready && <button className={'btn' + (st.live ? '' : ' primary')} disabled={busy === 'mode'} onClick={mode}>{st.live ? 'Switch to demo data' : 'Switch to live data'}</button>}
            {st.connected && <button className="btn danger" onClick={disconnect}>Disconnect Google</button>}
          </div>
          {result && (
            <div className="note" style={{ marginTop: 10 }}>
              {result.r ? <><span style={{ color: 'var(--success)' }}>✓ Connection works.</span> Last 7 days: {fmt(result.r.totals.ESTIMATED_EARNINGS, { format: 'currency' }, result.r.currency)} earned, {Math.round(result.r.totals.IMPRESSIONS || 0).toLocaleString()} impressions.</>
                : <span style={{ color: result.ok === false ? 'var(--danger)' : undefined }}>{result.ok === false ? '✕ ' : ''}{result.text}</span>}
            </div>
          )}
        </Step>
      </div>
      <div className="card" style={{ marginTop: 14 }}><h3 style={{ marginBottom: 6 }}>Who sees what</h3><p className="muted">You and your sub-admins all use this one connection. Each person only sees the sites, metrics and filters you gave them, and sub-admins you allow can share a part of that with their own team. Nobody else needs a Google login.</p></div>
    </>
  );
}
