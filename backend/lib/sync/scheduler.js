// Cron schedules for the AdSense sync (node-cron, business-day timezone = APP_TIMEZONE), modelled on AdNexus:
//   :20 every hour        yesterday + today                      (SYNC_TODAY_CRON)
//   04:15 every day       last ADSENSE_SYNC_LOOKBACK_DAYS days   (SYNC_RECENT_CRON)
//   every 10 minutes      one more step of the history backfill  (SYNC_BACKFILL_CRON)
// On start: today, then the recent window, then the backfill keeps going until it reaches the start of the data.
// SYNC_DISABLED=true turns the scheduler off (e.g. on API-only servers while a separate `npm run worker` does the syncing).
const cron = require('node-cron');
const db = require('../db');
const service = require('./service');

const log = (...a) => console.log('[sync]', ...a);
const warn = (...a) => console.warn('[sync]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tasks = [], started = false;

const safe = (label, fn) => async () => {
  try { if (!db.isReady()) await db.init(); await fn(); } catch (e) { warn(`${label} failed: ${e.message}`); }
};

async function boot() {
  let ok = await db.init(), tries = 0;
  while (!ok && started && tries < 20) { warn(`database not reachable yet (${db.status().error}); retrying in 30s`); await sleep(30000); ok = await db.init(); tries++; }
  if (!ok || !started) return;
  log(`database ready (${db.status().target})`);
  try { await service.syncToday(); log('boot: today synced'); } catch (e) { warn('boot today: ' + e.message); }
  try { await service.syncRecent(); log('boot: recent window synced'); } catch (e) { warn('boot recent: ' + e.message); }
  setTimeout(() => { if (started) service.backfillTick({ untilDone: true }).catch((e) => warn('boot backfill: ' + e.message)); }, parseInt(process.env.SYNC_BOOT_BACKFILL_DELAY_MS || '20000', 10));
}

function start() {
  if (started) return { enabled: true };
  if (process.env.SYNC_DISABLED === 'true') { log('scheduler disabled (SYNC_DISABLED=true)'); return { enabled: false, reason: 'disabled' }; }
  if (!db.configured() && !db.isReady()) { log('scheduler off: no database configured (set PG_HOST / PG_DATABASE or DATABASE_URL)'); return { enabled: false, reason: 'no database' }; }
  const c = service.crons(), opts = { timezone: c.timezone };
  for (const [name, expr] of [['today', c.today], ['recent', c.recent], ['backfill', c.backfill]]) if (!cron.validate(expr)) throw new Error(`Invalid cron expression for ${name}: "${expr}"`);
  tasks = [
    cron.schedule(c.today, safe('hourly today sync', () => service.syncToday()), opts),
    cron.schedule(c.recent, safe('daily recent sync', () => service.syncRecent()), opts),
    cron.schedule(c.backfill, safe('backfill', () => service.backfillTick()), opts),
  ];
  started = true;
  log(`scheduler on (${c.timezone}): today "${c.today}", recent "${c.recent}", backfill "${c.backfill}"`);
  boot().catch((e) => warn('boot: ' + e.message));
  return { enabled: true, ...c };
}
function stop() { tasks.forEach((t) => t.stop()); tasks = []; started = false; }

module.exports = { start, stop, isRunning: () => started };
