// In-memory PostgreSQL (pg-mem) for tests: no server needed. Adds the few things pg-mem lacks that real PostgreSQL has.
const crypto = require('crypto');
const { newDb, DataType } = require('pg-mem');

function createPgMemPool() {
  const mem = newDb();
  mem.public.registerFunction({ name: 'gen_random_uuid', returns: DataType.uuid, implementation: () => crypto.randomUUID(), impure: true });
  const regex = (operator, fn) => mem.public.registerOperator({ operator, left: DataType.text, right: DataType.text, returns: DataType.bool, implementation: fn });
  regex('~*', (a, b) => new RegExp(b, 'i').test(a));      // the filter "matches regex"
  regex('!~*', (a, b) => !new RegExp(b, 'i').test(a));    // "does not match regex"
  const { Pool } = mem.adapters.createPg();
  return new Pool();
}
module.exports = { createPgMemPool };
