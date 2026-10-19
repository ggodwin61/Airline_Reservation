const { AsyncLocalStorage } = require('node:async_hooks');

// Keep every statement in a transaction on its checked-out connection.
function createDatabase(pool) {
  const context = new AsyncLocalStorage();
  const execute = async (sql, params = []) => {
    const connection = context.getStore() || pool;
    const [rows] = await connection.execute(sql, params);
    return rows;
  };
  const db = {
    prepare(sql) {
      return {
        async all(...params) { return execute(sql, params); },
        async get(...params) { return (await execute(sql, params))[0]; },
        async run(...params) {
          const result = await execute(sql, params);
          return { changes: result.affectedRows, lastInsertRowid: result.insertId };
        }
      };
    },
    async exec(sql) { return (context.getStore() || pool).query(sql); },
    async withConnection(operation) {
      if (context.getStore()) return operation();
      const connection = await pool.getConnection();
      try { return await context.run(connection, operation); }
      finally { connection.release(); }
    },
    transaction(operation) {
      const run = async (...args) => {
        if (context.getStore()) return operation(...args);
        const connection = await pool.getConnection();
        try {
          await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
          await connection.beginTransaction();
          const result = await context.run(connection, () => operation(...args));
          await connection.commit();
          return result;
        } catch (error) {
          await connection.rollback();
          throw error;
        } finally { connection.release(); }
      };
      run.immediate = run;
      return run;
    },
    async close() { await pool.end(); }
  };
  return db;
}

function connectionOptions(env = process.env) {
  const options = { host: env.MYSQL_HOST || '127.0.0.1', port: Number(env.MYSQL_PORT || 3306),
    user: env.MYSQL_USER || 'airline', password: env.MYSQL_PASSWORD || '', database: env.MYSQL_DATABASE || 'airline_reservation' };
  if (env.MYSQL_URL) {
    const url = new URL(env.MYSQL_URL);
    if (url.protocol !== 'mysql:') throw new Error('MYSQL_URL must use mysql://');
    Object.assign(options, { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)) });
  }
  return { ...options, waitForConnections: true, connectionLimit: 10, timezone: 'Z', dateStrings: true,
    charset: 'utf8mb4', supportBigNumbers: true, multipleStatements: false };
}
module.exports = { createDatabase, connectionOptions };
