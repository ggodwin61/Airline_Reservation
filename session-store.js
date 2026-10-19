const session = require('express-session');

class MySQLSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.timer = setInterval(() => this.prune().catch(error => this.emit('error', error)), 15 * 60 * 1000);
    this.timer.unref();
  }
  async initialize() {
    await this.db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      sid VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
      data MEDIUMTEXT NOT NULL, expires_at BIGINT NOT NULL,
      INDEX sessions_expiry_idx(expires_at)
    ) ENGINE=InnoDB`);
    await this.prune();
    return this;
  }
  expiry(value) {
    return value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
  }
  execute(callback, operation) { Promise.resolve().then(operation).then(result => callback(null, result), callback); }
  get(sid, callback) {
    this.execute(callback, async () => {
      const row = await this.db.prepare('SELECT data, expires_at FROM sessions WHERE sid=?').get(sid);
      if (!row) return null;
      if (row.expires_at <= Date.now()) { await this.db.prepare('DELETE FROM sessions WHERE sid=?').run(sid); return null; }
      return JSON.parse(row.data);
    });
  }
  set(sid, value, callback = () => {}) {
    this.execute(callback, () => this.db.prepare(`INSERT INTO sessions(sid,data,expires_at) VALUES (?,?,?)
      ON DUPLICATE KEY UPDATE data=?, expires_at=?`).run(sid, JSON.stringify(value), this.expiry(value), JSON.stringify(value), this.expiry(value)));
  }
  touch(sid, value, callback = () => {}) {
    this.execute(callback, () => this.db.prepare('UPDATE sessions SET expires_at=? WHERE sid=?').run(this.expiry(value), sid));
  }
  destroy(sid, callback = () => {}) { this.execute(callback, () => this.db.prepare('DELETE FROM sessions WHERE sid=?').run(sid)); }
  async prune() { await this.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now()); }
  close() { clearInterval(this.timer); }
}
module.exports = { MySQLSessionStore };
