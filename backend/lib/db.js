// PostgreSQL connection (same PG_* variables as AdNexus). Optional: without a configured database the dashboard keeps
// working from live / demo data and the sync scheduler stays off.
const { Pool, types } = require('pg');
types.setTypeParser(1082, (v) => v); // DATE columns come back as 'YYYY-MM-DD' strings, never shifted by the server's time zone
const schema = require('./schema');

let pool = null, ready = false, lastError = '';
const configured = () => !!(process.env.DATABASE_URL || process.env.PG_HOST || process.env.PG_DATABASE || pool);

function createPool() {
  const ssl = process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false;
  const common = { max: parseInt(process.env.PG_POOL_MAX || '10', 10), idleTimeoutMillis: 30000, connectionTimeoutMillis: parseInt(process.env.PG_CONNECT_TIMEOUT_MS || '10000', 10) };
  if (process.env.DATABASE_URL) return new Pool({ connectionString: process.env.DATABASE_URL, ssl, ...common });
  return new Pool({ host: process.env.PG_HOST || '127.0.0.1', port: parseInt(process.env.PG_PORT || '5432', 10), user: process.env.PG_USER, password: process.env.PG_PASSWORD, database: process.env.PG_DATABASE, ssl, ...common });
}

// tests inject an in-memory pool
function setPool(p) { pool = p; ready = false; }

// connect (once) and create the tables; safe to call again, e.g. when Postgres was down at start-up
async function init() {
  if (ready) return true;
  if (!pool) {
    if (!configured()) return false;
    pool = createPool();
    pool.on('error', (e) => { lastError = e.message; });
  }
  try { await pool.query('SELECT 1'); await schema.migrate(pool); ready = true; lastError = ''; return true; } catch (e) { lastError = e.message || String(e); ready = false; return false; }
}

const isReady = () => ready;
const query = (sql, params) => pool.query(sql, params);
async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; } catch (e) { try { await c.query('ROLLBACK'); } catch { /* ignore */ } throw e; } finally { c.release(); }
}
const status = () => ({ configured: configured() || !!pool, ready, error: lastError, target: process.env.DATABASE_URL ? 'DATABASE_URL' : [process.env.PG_DATABASE, process.env.PG_HOST].filter(Boolean).join('@') });
async function close() { if (pool) { try { await pool.end(); } catch { /* ignore */ } } pool = null; ready = false; }

module.exports = { init, isReady, query, tx, status, setPool, close, configured };
