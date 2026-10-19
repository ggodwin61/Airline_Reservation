const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { normalizeEmail, validPassword } = require('./auth');
const { validEmail } = require('./request-validation');
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');
class RecoveryError extends Error {}
function createRecovery(db) {
  return {
    async issue(emailInput) {
      const email = normalizeEmail(emailInput);
      if (!validEmail(email)) throw new RecoveryError('Enter a valid account email.');
      const token = crypto.randomBytes(32).toString('hex');
      await db.transaction(async () => {
        const user = await db.prepare('SELECT id FROM users WHERE email=? FOR UPDATE').get(email);
        if (!user) throw new RecoveryError('Account not found.');
        await db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
        await db.prepare('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES (?,?,?)')
          .run(hashToken(token), user.id, Date.now() + 30 * 60 * 1000);
      }).immediate();
      return token;
    },
    async redeem({ email: emailInput, token, password, confirm_password }) {
      const email = normalizeEmail(emailInput);
      if (!validEmail(email) || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new RecoveryError('Invalid or expired reset code.');
      if (!validPassword(password) || password !== confirm_password) throw new RecoveryError('Use matching passwords with at least 8 characters and no more than 72 UTF-8 bytes.');
      const passwordHash = await bcrypt.hash(password, 12);
      await db.transaction(async () => {
        const user = await db.prepare('SELECT id FROM users WHERE email=? FOR UPDATE').get(email);
        const reset = await db.prepare('SELECT user_id,expires_at FROM password_resets WHERE token_hash=? FOR UPDATE').get(hashToken(token));
        if (!user || !reset || reset.user_id !== user.id || reset.expires_at <= Date.now()) throw new RecoveryError('Invalid or expired reset code.');
        await db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash, user.id);
        await db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
        await db.prepare("DELETE FROM sessions WHERE JSON_UNQUOTE(JSON_EXTRACT(data, '$.userId'))=?").run(String(user.id));
      }).immediate();
    }
  };
}
module.exports = { createRecovery, RecoveryError };
