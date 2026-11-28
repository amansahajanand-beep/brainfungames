/* Connections page (admin): connect Google AdSense with OAuth, pick the AdSense account, test, go live / back to demo. */
let cnBanner = null, cnAccounts = null;

async function refreshMe() {
  me = await api('/me');
  const b = $('#modeBadge'); b.textContent = me.mode === 'live' ? 'Live data' : 'Demo data'; b.className = 'sb-sub ' + (me.mode === 'live' ? '' : 'demo');
  resetOverview(); resetReports();
}
function cnReadHash() {
  const m = /^#oauth=(ok|error)(?:&(.*))?$/.exec(location.hash); if (!m) return;
  const p = new URLSearchParams(m[2] || '');
  cnBanner = m[1] === 'ok' ? { ok: true, text: p.get('next') === 'choose' ? 'Google account connected. Now choose which AdSense account to use.' : 'Google account connected.' }
    : { ok: false, text: 'Google connection failed: ' + (p.get('msg') || 'unknown error') };
  history.replaceState(null, '', location.pathname + location.search);
}
const cnStep = (n, title, done, body) => `<div class="cn-step ${done ? 'done' : ''}"><div class="cn-num">${done ? '✓' : n}</div><div class="cn-main"><h3>${title}</h3>${body}</div></div>`;

async function loadConnections() {
  const v = $('#view-connections'); cnReadHash();
  let st; try { st = await api('/integration'); } catch (err) { v.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; return; }
  cnAccounts = null;
  if (st.connected) { try { cnAccounts = (await api('/integration/accounts')).accounts; } catch (e) { cnAccounts = null; cnBanner = cnBanner || { ok: false, text: e.message }; } }
  const pill = st.live ? '<span class="tag">Live data</span>' : st.connected && st.account ? '<span class="tag grey">Connected · showing demo data</span>' : '<span class="tag warn">Demo data · not connected</span>';
  const acctName = (cnAccounts || []).find((a) => a.id === st.account);
  v.innerHTML = `
  <div class="page-head"><div><h1 class="page-title">Connections</h1><div class="page-sub">Connect your Google AdSense account so every report uses your real earnings.</div></div><div class="head-actions">${pill}</div></div>
  ${!st.hasCredentials ? '<div class="errbox" style="margin-bottom:14px">Google sign-in is not set up on the server yet. Ask whoever manages the server to configure it.</div>' : ''}
  ${cnBanner ? `<div class="${cnBanner.ok ? 'okbox' : 'errbox'}" style="margin-bottom:14px">${esc(cnBanner.text)}</div>` : ''}
  <div class="card cn">
    ${cnStep(1, 'Connect your Google account', st.connected, `
      <p class="muted">${st.connected ? `Connected${st.email ? ' as <b>' + esc(st.email) + '</b>' : ''}${st.connectedAt ? ' on ' + esc(new Date(st.connectedAt).toLocaleDateString()) : ''}. The dashboard only has <b>read-only</b> access to AdSense reports.` : 'You&rsquo;ll be sent to Google to approve <b>read-only</b> access to your AdSense reports, then brought back here.'}</p>
      <button class="btn ${st.connected ? '' : 'primary'}" data-cn="connect" ${st.hasCredentials ? '' : 'disabled title="Add the OAuth client to .env first"'}>${ic('plug', 'sm')} ${st.connected ? 'Reconnect' : 'Connect with Google'}</button>`)}
    ${cnStep(2, 'Choose the AdSense account', !!st.account, !st.connected ? '<p class="muted">Connect your Google account first.</p>' : cnAccounts === null ? '<p class="muted">Could not load your AdSense accounts. Check that the AdSense Management API is enabled, then try again.</p>'
      : !cnAccounts.length ? '<p class="muted">This Google user has no AdSense account.</p>' : `
      <div class="frow2"><select id="cnAcct">${st.account ? '' : '<option value="">Select an account…</option>'}${cnAccounts.map((a) => `<option value="${esc(a.id)}" ${a.id === st.account ? 'selected' : ''}>${esc(a.name)} · ${esc(a.id)}</option>`).join('')}</select>
      <button class="btn primary" data-cn="account">Use this account</button></div>`)}
    ${cnStep(3, 'Go live', st.live, `
      <p class="muted">${st.live ? `Reports now use live data from <b>${esc((acctName && acctName.name) || st.accountName || st.account)}</b>.` : st.connected && st.account ? 'Connected, but the dashboard is currently showing demo data.' : 'Finish the steps above to switch from demo data to your real AdSense data.'}</p>
      <div class="head-actions"><button class="btn" data-cn="test" ${st.connected && st.account ? '' : 'disabled'}>Test connection</button>
      ${st.connected && st.account ? `<button class="btn ${st.live ? '' : 'primary'}" data-cn="mode" data-demo="${st.live ? 1 : 0}">${st.live ? 'Switch to demo data' : 'Switch to live data'}</button>` : ''}
      ${st.connected ? '<button class="btn danger" data-cn="disconnect">Disconnect Google</button>' : ''}</div><div id="cnResult" class="note" style="margin-top:10px"></div>`)}
  </div>
  <div class="card" style="margin-top:14px"><h3 style="margin-bottom:6px">Who sees what</h3><p class="muted">You and your sub-admins all use this one connection. Each person only sees the sites, metrics and filters you gave them, and sub-admins you allow can share a part of that with their own team. Nobody else needs a Google login.</p></div>`;
  cnBanner = null;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('#view-connections [data-cn]'); if (!b) return; const a = b.dataset.cn;
  const busy = (on) => { b.disabled = on; };
  try {
    busy(true);
    if (a === 'connect') { const { url } = await api('/integration/connect', { method: 'POST', body: {} }); location.href = url; return; }
    if (a === 'account') { const id = $('#cnAcct').value; if (!id) { busy(false); return toast('Choose an account'); } await api('/integration/account', { method: 'POST', body: { account: id } }); toast('AdSense account selected'); await refreshMe(); return loadConnections(); }
    if (a === 'test') {
      $('#cnResult').textContent = 'Testing…';
      const r = await api('/integration/test', { method: 'POST', body: {} }); const t = r.totals || {};
      $('#cnResult').innerHTML = `<span style="color:var(--success)">✓ Connection works.</span> Last 7 days: ${esc(fmt(t.ESTIMATED_EARNINGS, { format: 'currency' }, r.currency))} earned, ${esc(Math.round(t.IMPRESSIONS || 0).toLocaleString())} impressions.`; busy(false); return;
    }
    if (a === 'mode') { await api('/integration/mode', { method: 'POST', body: { useDemo: b.dataset.demo === '1' } }); await refreshMe(); toast(me.mode === 'live' ? 'Now showing live data' : 'Now showing demo data'); return loadConnections(); }
    if (a === 'disconnect') {
      busy(false);
      return confirmBox('Disconnect Google?', 'Access for this app is revoked at Google and the dashboard goes back to demo data. Your users and their permissions are kept.', 'Disconnect', async () => {
        try { await api('/integration/disconnect', { method: 'POST', body: {} }); await refreshMe(); toast('Disconnected'); loadConnections(); } catch (err) { toast(err.message); }
      });
    }
  } catch (err) { busy(false); if (a === 'test') $('#cnResult').innerHTML = `<span style="color:var(--danger)">✕ ${esc(err.message)}</span>`; else toast(err.message); }
});
