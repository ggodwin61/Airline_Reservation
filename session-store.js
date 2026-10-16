const session = require('express-session');
const Database = require('better-sqlite3');

class SQLiteSessionStore extends session.Store {
  constructor(filename) {
    super();
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires_at INTEGER NOT NULL
    ) STRICT; CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);`);
    this.prune();
    this.timer = setInterval(() => {
      try { this.prune(); } catch (error) { this.emit('error', error); }
    }, 15 * 60 * 1000);
    this.timer.unref();
  }

  execute(callback, operation) {
    let result;
    try { result = operation(); } catch (error) {
      queueMicrotask(() => callback(error));
      return;
    }
    queueMicrotask(() => callback(null, result));
  }

  expiry(value) {
    return value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
  }

  get(sid, callback) {
    this.execute(callback, () => {
      const row = this.db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?').get(sid);
      if (!row) return null;
      if (row.expires_at <= Date.now()) {
        this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        return null;
      }
      return JSON.parse(row.data);
    });
  }

  set(sid, value, callback = () => {}) {
    this.execute(callback, () => {
      this.db.prepare(`INSERT INTO sessions(sid, data, expires_at) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`)
        .run(sid, JSON.stringify(value), this.expiry(value));
    });
  }

  touch(sid, value, callback = () => {}) {
    this.execute(callback, () => {
      this.db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?').run(this.expiry(value), sid);
    });
  }

  destroy(sid, callback = () => {}) {
    this.execute(callback, () => this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid));
  }

  prune() {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  }

  close() {
    clearInterval(this.timer);
    this.db.close();
  }
}

module.exports = { SQLiteSessionStore };
