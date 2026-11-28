// Runs only the sync scheduler (no web server), like AdNexus's `npm run worker`.
// Use it when the API runs elsewhere with SYNC_DISABLED=true, or to keep syncing independent of web restarts.
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* no .env */ }
const scheduler = require('../lib/sync/scheduler');

const r = scheduler.start();
if (!r.enabled) { console.error('Scheduler not started: ' + r.reason); process.exit(1); }
process.on('SIGINT', () => { scheduler.stop(); process.exit(0); });
process.on('SIGTERM', () => { scheduler.stop(); process.exit(0); });
