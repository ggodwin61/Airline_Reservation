const nodeTest = require('node:test');
const crypto = require('node:crypto');
const { openDatabase: openApplicationDatabase } = require('../database');
const { connectionOptions } = require('../mysql-client');
const test = (name, ...args) => nodeTest(name, { skip: !process.env.MYSQL_TEST_URL && 'Set MYSQL_TEST_URL to run MySQL integration tests.' }, ...args);
async function openDatabase({ seedDemo = true } = {}) {
  const mysql = require('mysql2/promise');
  const options = connectionOptions({ MYSQL_URL: process.env.MYSQL_TEST_URL });
  const admin = await mysql.createConnection(options);
  const name = `airline_test_${crypto.randomBytes(10).toString('hex')}`;
  let db;
  try {
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs`);
    // Workflow fixtures need empty, deterministic Economy inventories. Cabin
    // upgrades and randomized demo passengers have their own integration tests.
    db = await openApplicationDatabase({ ...options, database: name }, { seedDemo, populateDemoCabins: false });
  } catch (error) {
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
    throw error;
  }
  const close = db.close.bind(db);
  db.close = async () => {
    try { await close(); await admin.query(`DROP DATABASE \`${name}\``); }
    finally { await admin.end(); }
  };
  return db;
}
module.exports = { test, openDatabase };
