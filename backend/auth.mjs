import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const sessionAge = 12 * 60 * 60;
const loginWindow = 60_000;
const cookieName = 'sanacare_accounts_session';
const dummySalt = randomBytes(16);
const dummyHash = randomBytes(64);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function requestToken(req) {
  const cookie = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(cookieName + '='));
  const token = cookie?.slice(cookieName.length + 1) || '';
  return /^[a-f0-9]{64}$/.test(token) ? tokenDigest(token) : null;
}

function sendCookie(res, token, age) {
  res.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (process.env.SANACARE_PUBLIC_ORIGIN ? '; Secure' : ''));
}

export function openAccounts(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt BLOB NOT NULL, password_hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      tab_key TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
  `);
  const readSession = db.prepare(`
    SELECT accounts.id, accounts.email, sessions.tab_key AS tabKey
    FROM sessions JOIN accounts ON accounts.id = sessions.account_id
    WHERE sessions.token_hash = ? AND sessions.expires > ?
  `);
  const getAccount = db.prepare('SELECT id, salt, password_hash AS hash FROM accounts WHERE email = ?');
  const insertAccount = db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?)');
  const insertSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const pruneSessions = db.prepare('DELETE FROM sessions WHERE expires <= ?');
  const attemptWindows = new Map();
  let pending = 0;

  function session(req) {
    const hash = requestToken(req);
    return hash ? readSession.get(hash, Date.now()) ?? null : null;
  }

  function requireSession(req) {
    const current = session(req);
    // A tab left open during an account switch cannot act under the new cookie.
    if (!current || req.headers['x-sanacare-session'] !== current.tabKey) {
      throw new HttpError(401, 'Your session ended. Sign in again.');
    }
    return current;
  }

  async function login(req, res, body, create) {
    if (session(req)) throw new HttpError(409, 'An account is already signed in. Reload this page.');
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const passwordLength = Array.from(password).length;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, 'Enter a valid email address.');
    }
    if (passwordLength < 8 || passwordLength > 128) {
      throw new HttpError(400, 'Enter a password with 8 to 128 characters.');
    }

    const now = Date.now();
    for (const [key, record] of attemptWindows) {
      if (record.expires <= now) attemptWindows.delete(key);
    }
    let record = attemptWindows.get(email);
    if (!record) {
      if (attemptWindows.size >= 10000) throw new HttpError(429, 'Too many sign-in attempts. Try again later.');
      record = { expires: now + loginWindow, attempts: 0 };
      attemptWindows.set(email, record);
    }
    if (record.attempts >= 12 || pending >= 2) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((record.expires - now) / 1000))));
      throw new HttpError(429, 'Too many sign-in attempts. Try again in a minute.');
    }
    record.attempts++;
    const account = getAccount.get(email);
    const salt = create ? randomBytes(16) : account?.salt ?? dummySalt;
    pending++;
    let hash;
    try {
      hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
    } finally {
      pending--;
    }

    let id;
    if (create) {
      if (getAccount.get(email)) throw new HttpError(409, 'This email is already registered. Sign in instead.');
      id = randomUUID();
      insertAccount.run(id, email, salt, hash);
    } else {
      const valid = timingSafeEqual(hash, account?.hash ?? dummyHash);
      if (!valid || !account) throw new HttpError(401, 'Email or password is incorrect.');
      id = account.id;
    }

    pruneSessions.run(Date.now());
    const token = randomBytes(32).toString('hex');
    const tabKey = randomUUID();
    insertSession.run(tokenDigest(token), id, tabKey, Date.now() + sessionAge * 1000);
    sendCookie(res, token, sessionAge);
    return { email, tabKey };
  }

  function logout(req, res) {
    requireSession(req);
    deleteSession.run(requestToken(req));
    sendCookie(res, '', 0);
  }

  async function requestReset(email) {
    email = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM || !process.env.SANACARE_PUBLIC_ORIGIN) {
      throw new HttpError(503, 'Password recovery is not configured.');
    }
    const now = Date.now();
    for (const [key, record] of attemptWindows) if (record.expires <= now) attemptWindows.delete(key);
    const key = 'reset:' + email;
    if (attemptWindows.size >= 10000 && !attemptWindows.has(key)) throw new HttpError(429, 'Try again later.');
    const limit = attemptWindows.get(key) ?? { expires: now + 60_000, attempts: 0 };
    if (++limit.attempts > 3) throw new HttpError(429, 'Try again later.');
    attemptWindows.set(key, limit);
    const account = getAccount.get(email);
    if (!account) return;
    const token = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM password_resets WHERE expires <= ? OR account_id = ?').run(now, account.id);
    db.prepare('INSERT INTO password_resets VALUES (?, ?, ?)').run(tokenDigest(token), account.id, now + 30 * 60_000);
    const link = process.env.SANACARE_PUBLIC_ORIGIN + '/#reset=' + token;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: process.env.RESEND_FROM, to: [email], subject: 'Reset your SanaCare password', text: `Use this link within 30 minutes to reset your password: ${link}\n\nIf you did not request this, you can ignore this email.` }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) console.error('Password recovery email delivery failed:', response.status);
    } catch { console.error('Password recovery email delivery failed.'); }
  }

  async function resetPassword(token, password) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new HttpError(400, 'This reset link is invalid or expired.');
    if (typeof password !== 'string' || Array.from(password).length < 8 || Array.from(password).length > 128) throw new HttpError(400, 'Enter a password with 8 to 128 characters.');
    const hashToken = tokenDigest(token);
    const row = db.prepare('SELECT account_id FROM password_resets WHERE token_hash = ? AND expires > ?').get(hashToken, Date.now());
    if (!row) throw new HttpError(400, 'This reset link is invalid or expired.');
    const salt = randomBytes(16);
    if (pending >= 2) throw new HttpError(429, 'Try again later.');
    pending++;
    let hash;
    try { hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }); }
    finally { pending--; }
    db.exec('BEGIN IMMEDIATE');
    try {
      const used = db.prepare('DELETE FROM password_resets WHERE token_hash = ? AND expires > ? RETURNING account_id').get(hashToken, Date.now());
      if (!used) throw new HttpError(400, 'This reset link is invalid or expired.');
      db.prepare('UPDATE accounts SET salt = ?, password_hash = ? WHERE id = ?').run(salt, hash, used.account_id);
      db.prepare('DELETE FROM sessions WHERE account_id = ?').run(used.account_id);
      db.prepare('DELETE FROM password_resets WHERE account_id = ?').run(used.account_id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  return { session, requireSession, login, logout, requestReset, resetPassword };
}

