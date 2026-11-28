// One-time helper: obtains a Google refresh token (read-only AdSense scope) and lists your AdSense account IDs.
// Usage: put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env, then run: npm run auth
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const ENV = path.join(__dirname, '..', '.env');
try { process.loadEnvFile(ENV); } catch { /* handled below */ }

const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = process.env;
if (!id || !secret) { console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first (see .env.example).'); process.exit(1); }

const PORT = 8085, REDIRECT = `http://localhost:${PORT}/oauth2callback`;
const state = crypto.randomBytes(16).toString('hex');
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: id, redirect_uri: REDIRECT, response_type: 'code', access_type: 'offline', prompt: 'consent',
  scope: 'https://www.googleapis.com/auth/adsense.readonly', state, code_challenge: challenge, code_challenge_method: 'S256',
});

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, REDIRECT);
  if (u.pathname !== '/oauth2callback') { res.writeHead(404).end(); return; }
  const done = (msg, code = 200) => { res.writeHead(code, { 'content-type': 'text/plain' }).end(msg); };
  if (u.searchParams.get('state') !== state) return done('State mismatch', 400);
  if (u.searchParams.get('error')) { done('Authorization failed: ' + u.searchParams.get('error'), 400); console.error('Denied:', u.searchParams.get('error')); return server.close(); }
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: u.searchParams.get('code'), client_id: id, client_secret: secret, redirect_uri: REDIRECT, grant_type: 'authorization_code', code_verifier: verifier }),
    });
    const j = await r.json();
    if (!r.ok || !j.refresh_token) throw new Error(j.error_description || j.error || 'No refresh token returned (revoke the app at myaccount.google.com/permissions and retry)');
    saveToken(j.refresh_token);
    done('Done! You can close this tab and return to the terminal.');
    await listAccounts(j.access_token);
  } catch (e) { done('Error: ' + e.message, 500); console.error(e.message); }
  server.close();
});

function saveToken(t) {
  let env = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  env = /^GOOGLE_REFRESH_TOKEN=.*$/m.test(env) ? env.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m, () => 'GOOGLE_REFRESH_TOKEN=' + t) : env + `\nGOOGLE_REFRESH_TOKEN=${t}\n`;
  fs.writeFileSync(ENV, env);
  console.log('\nRefresh token saved to .env (GOOGLE_REFRESH_TOKEN). Keep that file private.');
}
async function listAccounts(at) {
  const r = await fetch('https://adsense.googleapis.com/v2/accounts', { headers: { authorization: 'Bearer ' + at } });
  const j = await r.json();
  if (!r.ok) return console.error('Could not list accounts:', j.error && j.error.message, '\n(Is the AdSense Management API enabled in your Google Cloud project?)');
  console.log('\nYour AdSense accounts - set ADSENSE_ACCOUNT in .env to one of:');
  (j.accounts || []).forEach((a) => console.log(`  ${a.name.replace('accounts/', '')}   ${a.displayName || ''}`));
  console.log('\nThen restart: npm start');
}

server.listen(PORT, 'localhost', () => {
  console.log('Open this URL in your browser and approve read-only AdSense access:\n\n' + url + '\n');
  console.log(`Waiting for Google to redirect to ${REDIRECT} ...`);
});
