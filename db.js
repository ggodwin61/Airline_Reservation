const path = require('node:path');
const { openDatabase } = require('./database');

module.exports = openDatabase(process.env.DB_PATH || path.join(__dirname, 'airline.db'));
