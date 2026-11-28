// Sets a new password for a user straight in the database (use when you are locked out).
//   npm run reset-password -- admin NewPassword123
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* no .env */ }
const store = require('../lib/store');
(async () => {
  const [name, pw] = process.argv.slice(2);
  if (!name || !pw || pw.length < 8) { console.error('Usage: npm run reset-password -- <username> <new password, 8+ characters>'); process.exit(1); }
  await store.init();
  const u = store.users.all().find((x) => x.username.toLowerCase() === name.toLowerCase());
  if (!u) { console.error(`No user "${name}". Existing: ${store.users.all().map((x) => x.username).join(', ')}`); process.exit(1); }
  u.passwordHash = store.hashPassword(pw); u.active = true;
  await store.users.update(u);
  console.log(`Password updated for "${u.username}". The running server picks it up within ~30 seconds (or restart it).`);
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
