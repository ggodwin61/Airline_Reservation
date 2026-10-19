const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase, connectionOptions } = require('../mysql-client');

function harness() {
  const events = [];
  let id = 0;
  const pool = {
    async execute(sql, params) { events.push(['pool', sql, params]); return [[{ id: 7 }]]; },
    async end() { events.push(['end']); },
    async getConnection() {
      const label = ++id;
      const connection = {
        async query(sql) { events.push([label, sql]); },
        async execute(sql, params) { events.push([label, sql, params]); return [sql.startsWith('SELECT') ? [{ id: label }] : { affectedRows: 1, insertId: 23 }]; },
        async beginTransaction() { events.push([label, 'begin']); },
        async commit() { events.push([label, 'commit']); },
        async rollback() { events.push([label, 'rollback']); },
        release() { events.push([label, 'release']); }
      };
      return connection;
    }
  };
  return { db: createDatabase(pool), events };
}

test('MySQL options decode URL credentials and keep safe driver defaults', () => {
  const options = connectionOptions({ MYSQL_URL: 'mysql://demo:p%40ss@db.example:3307/airline' });
  assert.equal(options.password, 'p@ss'); assert.equal(options.database, 'airline'); assert.equal(options.port, 3307);
  assert.equal(options.multipleStatements, false); assert.equal(options.dateStrings, true);
  assert.throws(() => connectionOptions({ MYSQL_URL: 'file:///airline.db' }), /mysql/);
});

test('transaction statements and nested operations share one connection until commit', async () => {
  const { db, events } = harness();
  const result = await db.transaction(async () => {
    const first = await db.prepare('SELECT id FROM flights WHERE id=?').get(12);
    const inserted = await db.transaction(async () => db.prepare('INSERT INTO passengers(first_name) VALUES (?)').run('Demo')).immediate();
    assert.equal(first.id, 1); return inserted;
  }).immediate();
  assert.deepEqual(result, { changes: 1, lastInsertRowid: 23 });
  assert.deepEqual(events.map(e => e[1]), ['SET TRANSACTION ISOLATION LEVEL READ COMMITTED','begin','SELECT id FROM flights WHERE id=?','INSERT INTO passengers(first_name) VALUES (?)','commit','release']);
  assert.deepEqual(events[2][2], [12]);
});

test('a failed operation rolls back and releases its connection without committing', async () => {
  const { db, events } = harness(); const failure = new Error('payment failed');
  await assert.rejects(db.transaction(async () => { throw failure; }).immediate(), error => error === failure);
  assert.deepEqual(events.map(e => e[1]), ['SET TRANSACTION ISOLATION LEVEL READ COMMITTED','begin','rollback','release']);
});

test('concurrent transactions never borrow each other’s connections', async () => {
  const { db, events } = harness();
  const operation = () => db.transaction(async () => {
    const one = await db.prepare('SELECT id').get();
    await new Promise(resolve => setImmediate(resolve));
    const two = await db.prepare('SELECT id').get();
    assert.equal(one.id, two.id); return one.id;
  }).immediate();
  assert.deepEqual((await Promise.all([operation(), operation()])).sort(), [1,2]);
  assert.equal(events.filter(e => e[1] === 'commit').length, 2);
  assert.deepEqual(await db.prepare('SELECT id').get(), { id: 7 });
});

test('schema initialization scope pins its connection without starting a transaction', async () => {
  const { db, events } = harness();
  await db.withConnection(async () => {
    await db.prepare('SELECT GET_LOCK(?)').get('schema');
    await db.exec('CREATE TABLE example(id INT)');
    await db.prepare('SELECT RELEASE_LOCK(?)').get('schema');
  });
  assert.deepEqual(events.map(e => e[1]), ['SELECT GET_LOCK(?)','CREATE TABLE example(id INT)','SELECT RELEASE_LOCK(?)','release']);
});
