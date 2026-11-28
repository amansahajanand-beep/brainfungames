// Applies db/schema.sql (version 001_init) and then every db/migrations/NNN_*.sql, once each, in order.
// Applied versions are recorded in schema_migrations, so starting the server again changes nothing.
const fs = require('fs');
const path = require('path');

const DB_DIR = path.join(__dirname, '..', 'db');
function files() {
  const dir = path.join(DB_DIR, 'migrations');
  const more = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort() : [];
  return [['001_init', path.join(DB_DIR, 'schema.sql')], ...more.map((f) => [f.replace(/\.sql$/, ''), path.join(dir, f)])];
}

async function migrate(pool) {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  try { await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'); } catch { /* gen_random_uuid() is built in from PostgreSQL 13 */ }
  const done = new Set((await pool.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
  for (const [version, file] of files()) {
    if (done.has(version)) continue;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      try { await c.query('SELECT pg_advisory_xact_lock(727001)'); } catch { /* two servers starting together wait for each other on real PostgreSQL */ }
      const again = (await c.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version])).rows.length;
      if (!again) { await c.query(fs.readFileSync(file, 'utf8')); await c.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]); }
      await c.query('COMMIT');
    } catch (e) { try { await c.query('ROLLBACK'); } catch { /* ignore */ } throw new Error(`Migration ${version} failed: ${e.message}`); } finally { c.release(); }
  }
}
module.exports = { migrate };
