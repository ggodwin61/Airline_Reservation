const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const { validEmail } = require('./request-validation');

const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validPassword = value => typeof value === 'string' && value.length >= 8 && Buffer.byteLength(value, 'utf8') <= 72;
const publicUserColumns = 'id, first_name, last_name, email, role';

class RegistrationError extends Error {}

function createAuth(db) {
  let dummyHash;
  return {
    async register(input) {
      const first_name = typeof input.first_name === 'string' ? input.first_name.trim() : '';
      const last_name = typeof input.last_name === 'string' ? input.last_name.trim() : '';
      const email = normalizeEmail(input.email);
      if (!first_name || !last_name || first_name.length > 80 || last_name.length > 80) throw new RegistrationError('Enter a first and last name (up to 80 characters each).');
      if (!validEmail(email)) throw new RegistrationError('Enter a valid email address.');
      if (!validPassword(input.password)) throw new RegistrationError('Use a password with at least 8 characters and no more than 72 UTF-8 bytes.');
      if (input.password !== input.confirm_password) throw new RegistrationError('Passwords do not match.');
      if ((await db.prepare('SELECT id FROM users WHERE email = ?').get(email))) throw new RegistrationError('An account with this email already exists. Please log in.');
      const passwordHash = await bcrypt.hash(input.password, 12);
      let result;
      try {
        result = (await db.prepare("INSERT INTO users(first_name, last_name, email, password_hash, role) VALUES (?, ?, ?, ?, 'customer')")
          .run(first_name, last_name, email, passwordHash));
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new RegistrationError('An account with this email already exists. Please log in.');
        throw error;
      }
      return (await db.prepare(`SELECT ${publicUserColumns} FROM users WHERE id = ?`).get(result.lastInsertRowid));
    },
    async authenticate(emailInput, password) {
      const email = normalizeEmail(emailInput);
      if (!validEmail(email) || !validPassword(password)) return null;
      const user = (await db.prepare(`SELECT ${publicUserColumns}, password_hash FROM users WHERE email = ?`).get(email));
      // A missing email still performs bcrypt work rather than skipping verification.
      const match = await bcrypt.compare(password, user ? user.password_hash : await (dummyHash ||= bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12)));
      if (!match || !user) return null;
      const { password_hash, ...safeUser } = user;
      return { ...safeUser, credentialHash: crypto.createHash('sha256').update(password_hash).digest('hex') };
    },
    async attachUser(req, res, next) {
      const row = Number.isInteger(req.session.userId)
        ? await db.prepare(`SELECT ${publicUserColumns}, password_hash FROM users WHERE id = ?`).get(req.session.userId) : null;
      req.user = null;
      if (row && req.session.credentialHash === crypto.createHash('sha256').update(row.password_hash).digest('hex')) {
        const { password_hash, ...safeUser } = row;
        req.user = safeUser;
      }
      if (!req.user) delete req.session.userId;
      res.locals.currentUser = req.user;
      next();
    }
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return res.redirect(303, '/login');
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return res.redirect(303, '/login');
  if (req.user.role !== 'admin') return res.status(403).render('error', { message: 'Administrator access is required.' });
  next();
}

function csrfProtection(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;
  if (req.method === 'POST') {
    const supplied = req.body?._csrf;
    const expected = req.session.csrfToken;
    if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'Your session expired. Reload and try again.' });
      return res.status(403).render('error', { message: 'This form has expired. Reload the page and try again.' });
    }
  }
  next();
}

module.exports = { createAuth, requireAuth, requireAdmin, csrfProtection, normalizeEmail, validPassword, RegistrationError };
