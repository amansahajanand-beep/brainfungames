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
      <div class="svcpick"><div class="note" style="margin-bottom:4px">Also let this app read (tick the services you use; you can reconnect later to add more):</div>
        ${CN_SVCS.map(([k, l]) => `<label class="opt"><input type="checkbox" data-svcpick="${k}" ${st.services[k].authorized ? 'checked' : ''}> ${l}</label>`).join('')}</div>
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
  ${cnServicesCard(st)}
  <div class="card" style="margin-top:14px"><h3 style="margin-bottom:6px">Who sees what</h3><p class="muted">You and your sub-admins all use this one connection. Each person only sees the sites, metrics and filters you gave them, and sub-admins you allow can share a part of that with their own team. Nobody else needs a Google login.</p></div>`;
  cnBanner = null;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('#view-connections [data-cn]'); if (!b) return; const a = b.dataset.cn;
  const busy = (on) => { b.disabled = on; };
  try {
    busy(true);
    if (a === 'connect') { const { url } = await api('/integration/connect', { method: 'POST', body: { services: $$('[data-svcpick]').filter((i) => i.checked).map((i) => i.dataset.svcpick) } }); location.href = url; return; }
    if (a === 'account') { const id = $('#cnAcct').value; if (!id) { busy(false); return toast('Choose an account'); } await api('/integration/account', { method: 'POST', body: { account: id } }); toast('AdSense account selected'); await refreshMe(); return loadConnections(); }
    if (a === 'test') {
      $('#cnResult').textContent = 'Testing…';
      const r = await api('/integration/test', { method: 'POST', body: {} }); const t = r.totals || {};
      $('#cnResult').innerHTML = `<span style="color:var(--success)">✓ Connection works.</span> Last 7 days: ${esc(fmt(t.ESTIMATED_EARNINGS, { format: 'currency' }, r.currency))} earned, ${esc(Math.round(t.IMPRESSIONS || 0).toLocaleString())} impressions.`; busy(false); return;
    }
    if (a === 'mode') { await api('/integration/mode', { method: 'POST', body: { useDemo: b.dataset.demo === '1' } }); await refreshMe(); toast(me.mode === 'live' ? 'Now showing live data' : 'Now showing demo data'); return loadConnections(); }
    if (a === 'svcSave' || a === 'svcFind' || a === 'svcToggle' || a === 'svcTest') { busy(false); return cnSvc(a, b.dataset.svc, b); }
    if (a === 'disconnect') {
      busy(false);
      return confirmBox('Disconnect Google?', 'Access for this app is revoked at Google and the dashboard goes back to demo data. Your users and their permissions are kept.', 'Disconnect', async () => {
        try { await api('/integration/disconnect', { method: 'POST', body: {} }); await refreshMe(); toast('Disconnected'); loadConnections(); } catch (err) { toast(err.message); }
      });
    }
  } catch (err) { busy(false); if (a === 'test') $('#cnResult').innerHTML = `<span style="color:var(--danger)">✕ ${esc(err.message)}</span>`; else toast(err.message); }
});

/* ---- sources used by the Finance sheet ---- */
const CN_SVCS = [['admob', 'AdMob'], ['admanager', 'Ad Manager'], ['ads', 'Google Ads'], ['firebase', 'Firebase / Google Analytics']];
const CN_INFO = {
  admob: ['AdMob', 'App revenue (earnings per app per day).'], admanager: ['Ad Manager', 'Extra app revenue from ad units.'],
  ads: ['Google Ads', 'Expense: campaign spend and paid installs.'], firebase: ['Firebase / Google Analytics', 'Installs and daily users. Each app picks its property in Apps.'],
};
function cnServicesCard(st) {
  const rows = CN_SVCS.map(([k]) => {
    const v = st.services[k], [name, desc] = CN_INFO[k];
    const pill = v.live ? '<span class="tag">Live</span>' : !st.connected ? '<span class="tag grey">Demo data</span>' : !v.authorized ? '<span class="tag grey">Not allowed yet: tick it above and reconnect</span>'
      : !v.configured ? '<span class="tag warn">Needs setup</span>' : v.enabled ? '<span class="tag warn">Check connection</span>' : '<span class="tag grey">Ready · using demo data</span>';
    const fields = k === 'admob' ? `<input id="svc-admob" list="dl-admob" value="${esc(v.account)}" placeholder="Publisher ID, e.g. pub-1234567890123456"><datalist id="dl-admob"></datalist>`
      : k === 'admanager' ? `<input id="svc-admanager" list="dl-admanager" value="${esc(v.account)}" placeholder="Network code, e.g. 12345678"><datalist id="dl-admanager"></datalist>`
      : k === 'ads' ? `<input id="svc-ads" value="${esc(v.account)}" placeholder="Customer ID, e.g. 123-456-7890"><input id="svc-ads-login" value="${esc(v.loginCustomerId)}" placeholder="Manager (MCC) ID, if any">` : '';
    const note = k === 'ads' ? (st.hasDeveloperToken ? '<div class="note">Developer token found in the server .env.</div>' : '<div class="note" style="color:var(--warning)">Add GOOGLE_ADS_DEVELOPER_TOKEN to the .env file and restart the server.</div>') : '';
    return `<div class="svc"><div class="svc-h"><div><b>${name}</b><div class="muted">${desc}</div></div>${pill}</div>
      ${fields ? `<div class="svcfields">${fields}${k !== 'ads' ? `<button class="btn small" data-cn="svcFind" data-svc="${k}">Find</button>` : ''}<button class="btn small" data-cn="svcSave" data-svc="${k}">Save</button></div>` : ''}${note}
      <div class="head-actions" style="margin-top:8px"><button class="btn small ${v.live ? '' : 'primary'}" data-cn="svcToggle" data-svc="${k}" data-on="${v.enabled ? 0 : 1}" ${v.authorized && v.configured ? '' : 'disabled'}>${v.enabled ? 'Switch to demo data' : 'Use live data'}</button>
      <button class="btn small" data-cn="svcTest" data-svc="${k}" ${v.authorized && v.configured ? '' : 'disabled'}>Test</button><span class="note" id="svcRes-${k}"></span></div></div>`;
  }).join('');
  return `<div class="card cn" style="margin-top:14px"><div class="card-head"><h3>Sources for the Finance sheet</h3><span class="sp"></span><span class="note">Until a source is live it shows demo data.</span></div>${rows}</div>`;
}
async function cnSvc(a, k, btn) {
  const out = $('#svcRes-' + k), say = (t, ok) => { if (out) out.innerHTML = ok === false ? `<span style="color:var(--danger)">${esc(t)}</span>` : ok ? `<span style="color:var(--success)">${esc(t)}</span>` : esc(t); };
  const val = (id) => ($(id) ? $(id).value.trim() : undefined);
  try {
    if (a === 'svcFind') {
      say('Looking…'); const { items } = await api('/integration/discover/' + k); const dl = $('#dl-' + k);
      if (dl) dl.innerHTML = items.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
      if (items.length === 1) { $('#svc-' + k).value = items[0].id; say('Found ' + items[0].name + '. Press Save.', true); } else say(items.length ? items.length + ' found. Pick one from the box, then Save.' : 'Nothing found for this Google account.', !!items.length);
      return;
    }
    if (a === 'svcSave') {
      const body = k === 'admob' ? { account: val('#svc-admob') } : k === 'admanager' ? { network: val('#svc-admanager') } : { customerId: val('#svc-ads'), loginCustomerId: val('#svc-ads-login') };
      await api('/integration/service/' + k, { method: 'PUT', body }); toast('Saved'); return loadConnections();
    }
    if (a === 'svcToggle') { await api('/integration/service/' + k, { method: 'PUT', body: { enabled: btn.dataset.on === '1' } }); resetFinance(); toast(btn.dataset.on === '1' ? 'Using live data' : 'Using demo data'); return loadConnections(); }
    if (a === 'svcTest') { say('Testing…'); const r = await api('/integration/service/' + k + '/test', { method: 'POST', body: {} }); say('Connection works. ' + r.rows + ' rows in the last 7 days.', true); }
  } catch (err) { say(err.message, false); }
}
