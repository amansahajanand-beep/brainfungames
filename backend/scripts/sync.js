// Manual sync from the command line (uses the same PG_* settings and .env as the server).
//   npm run sync -- today                          yesterday + today
//   npm run sync -- recent                         the last ADSENSE_SYNC_LOOKBACK_DAYS days
//   npm run sync -- range 2025-01-01 2025-03-31    a specific period
//   npm run sync -- backfill                       walk back through history until the start of the data
//   npm run sync -- reset-backfill                 walk the whole history again
//   npm run sync -- status
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* no .env */ }
const db = require('../lib/db');
const service = require('../lib/sync/service');

(async () => {
  const [cmd, a, b] = process.argv.slice(2);
  if (!(await db.init())) { console.error('Database not available: ' + (db.status().error || 'set PG_HOST / PG_DATABASE (or DATABASE_URL) in .env')); process.exit(1); }
  let r;
  switch (cmd) {
    case 'today': r = await service.syncToday(); break;
    case 'recent': r = await service.syncRecent(); break;
    case 'range': r = await service.syncRange(a, b); break;
    case 'backfill': r = await service.backfillTick({ untilDone: true }); break;
    case 'reset-backfill': r = await service.resetBackfill(); break;
    case 'status': r = await service.status(); break;
    default: console.log('Usage: npm run sync -- today | recent | range <from> <to> | backfill | reset-backfill | status'); process.exit(cmd ? 1 : 0);
  }
  console.log(JSON.stringify(r, null, 2));
  await db.close();
})().catch(async (e) => { console.error('Failed:', e.message); await db.close(); process.exit(1); });
