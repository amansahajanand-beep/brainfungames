// Runs the whole app (API, scheduler, stored data) on an IN-MEMORY PostgreSQL, so you can try Admin > Data sync without
// installing a database. Everything is lost when you stop it. For real use, set PG_* in .env and run `npm start`.
//   npm run dev:memdb
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'development';
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* no .env */ }
for (const k of ['PG_HOST', 'PG_DATABASE', 'DATABASE_URL']) delete process.env[k]; // never touch a real database from here
process.env.DATA_DIR = process.env.DATA_DIR || require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'adsense-memdb-'));
require('../lib/db').setPool(require('../test-helpers/pgmem').createPgMemPool());
const app = require('../server');
const scheduler = require('../lib/sync/scheduler');
app.ready.then(() => {
  const port = process.env.PORT || 3000;
  app.listen(port, () => { console.log(`AdSense dashboard (in-memory database) on http://localhost:${port}`); scheduler.start(); });
}, (e) => { console.error('Cannot start: ' + e.message); process.exit(1); });
