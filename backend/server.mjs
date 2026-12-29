import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { aiEnabled, answer } from './assistant.mjs';
import { HttpError, openAccounts } from './auth.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT || 3002);
const publicOrigin = process.env.SANACARE_PUBLIC_ORIGIN || '';
if (publicOrigin && (new URL(publicOrigin).origin !== publicOrigin || !publicOrigin.startsWith('https://'))) throw new Error('SANACARE_PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash.');
if (publicOrigin && !process.env.SANACARE_DATA_DIR) throw new Error('Set SANACARE_DATA_DIR to persistent storage.');
const accountRoot = resolve(root, process.env.SANACARE_DATA_DIR || 'data/account-build');
const recordRoot = resolve(accountRoot, 'records');
await mkdir(recordRoot, { recursive: true, mode: 0o700 });
const accounts = openAccounts(resolve(accountRoot, 'accounts.sqlite'));

const recordsSchema = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS requests (
    key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, status INTEGER NOT NULL,
    result TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS deleted (
    token TEXT PRIMARY KEY, snapshot TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK(id = 1), name TEXT NOT NULL
  );
  INSERT OR IGNORE INTO profile VALUES (1, '');
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, day TEXT NOT NULL,
    label TEXT NOT NULL, detail TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS medicines (
    id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, reminder_time TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS doses (
    medicine_id INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    day TEXT NOT NULL, PRIMARY KEY(medicine_id, day)
  );
  CREATE TABLE IF NOT EXISTS recovery_plan (
    id INTEGER PRIMARY KEY CHECK(id = 1), title TEXT NOT NULL,
    start_day TEXT NOT NULL, target_day TEXT NOT NULL, next_step TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS meal_plan_logs (
    plan_id INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    log_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS measurements (
    day TEXT PRIMARY KEY, weight REAL, sleep REAL, mood REAL,
    pulse REAL, body_fat REAL, height REAL, chest REAL, waist REAL, hip REAL
  );
`;

function withRecords(account, action) {
  // Only an ID loaded from the authenticated session can select a database.
  const db = new DatabaseSync(resolve(recordRoot, account.id + '.sqlite'));
  try {
    db.exec(recordsSchema);
    db.prepare('DELETE FROM deleted WHERE expires <= ?').run(Date.now());
    return action(db);
  } finally {
    db.close();
  }
}

const staticFiles = new Map([
  ['/', ['index.html', 'text/html']],
  ['/preview.png', ['preview.png', 'image/png']],
  ['/logo.svg', ['logo.svg', 'image/svg+xml']],
  ['/logo.jpg', ['logo.jpg', 'image/jpeg']],
  ['/logo-transparent.png', ['logo-transparent.png', 'image/png']],
  ['/favicon.svg', ['logo.svg', 'image/svg+xml']],
  ['/icons.svg', ['icons.svg', 'image/svg+xml']],
  ['/interactions.js', ['interactions.js', 'text/javascript']],
  ['/blurhash.js', ['blurhash.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
]);
const kinds = new Set(['water', 'meal', 'meal_plan', 'activity', 'recovery', 'symptom']);
const permittedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
if (publicOrigin) permittedHosts.add(new URL(publicOrigin).host);

function string(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function required(value, max, label) {
  const text = string(value);
  if (!text || text.length > max) throw new HttpError(400, `${label} needs 1–${max} characters.`);
  return text;
}

function day(value) {
  const date = string(value);
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+parsed) ||
      parsed.toISOString().slice(0, 10) !== date) throw new HttpError(400, 'Choose a valid date.');
  return date;
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req, limit = 28_000) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'Send JSON to this endpoint.');
  }
  const declaredLength = Number(req.headers['content-length'] || 0);
  if (declaredLength > limit) {
    req.resume();
    throw new HttpError(413, 'This request is too large.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      req.resume();
      throw new HttpError(413, 'This request is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const object = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!object || Array.isArray(object) || typeof object !== 'object') throw new Error();
    return object;
  } catch {
    throw new HttpError(400, 'Send a valid JSON object.');
  }
}

function dashboard(db, date) {
  return {
    aiEnabled,
    name: db.prepare('SELECT name FROM profile WHERE id = 1').get().name,
    entries: db.prepare('SELECT * FROM entries WHERE day <= ? ORDER BY day DESC, id DESC LIMIT 500').all(date),
    dailyCounts: db.prepare(`
      SELECT day, kind, COUNT(*) AS total FROM entries
      WHERE day BETWEEN date(?, '-13 days') AND ?
        AND kind IN ('activity', 'water', 'meal')
      GROUP BY day, kind
    `).all(date, date),
    mealPlan: db.prepare(`
      SELECT entries.*, meal_plan_logs.log_id IS NOT NULL AS logged
      FROM entries LEFT JOIN meal_plan_logs ON meal_plan_logs.plan_id = entries.id
      WHERE kind = 'meal_plan' AND day = ? ORDER BY id
    `).all(date),
    activityDays: db.prepare(`
      SELECT day, COUNT(*) AS count FROM (
        SELECT day FROM entries WHERE day <= ? AND kind <> 'meal_plan'
        UNION ALL SELECT day FROM doses WHERE day <= ?
        UNION ALL SELECT day FROM measurements WHERE day <= ?
      ) GROUP BY day ORDER BY day DESC
    `).all(date, date, date),
    recovery: db.prepare('SELECT title, start_day, target_day, next_step FROM recovery_plan WHERE id = 1').get() ?? null,
    measurements: db.prepare('SELECT * FROM measurements WHERE day <= ? ORDER BY day DESC LIMIT 90').all(date),
    medicines: db.prepare(`
      SELECT medicines.*, doses.medicine_id IS NOT NULL AS taken
      FROM medicines LEFT JOIN doses ON doses.medicine_id = medicines.id AND doses.day = ?
      ORDER BY reminder_time, id
    `).all(date),
  };
}

function verifyPhoto(image) {
  const match = /^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(image);
  if (!match || match[2].length % 4 !== 0) throw new HttpError(400, 'Choose a JPEG, PNG, or WebP photo.');
  const bytes = Buffer.from(match[2], 'base64');
  const signatures = {
    jpeg: bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    webp: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  };
  if (!signatures[match[1]]) throw new HttpError(400, 'The photo does not match its file format.');
}

function removed(db, snapshot) {
  if (!snapshot.row) throw new HttpError(404, 'This item was already removed.');
  const undo = randomUUID();
  db.prepare('INSERT INTO deleted VALUES (?, ?, ?)').run(undo, JSON.stringify(snapshot), Date.now() + 30_000);
  return [200, { deleted: true, undo }];
}

// Commit the write and its retry result together, with no asynchronous gaps.
function commitWrite(db, method, path, body, key) {
  const fingerprint = createHash('sha256').update(JSON.stringify([method, path, body])).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM requests WHERE expires <= ?').run(Date.now());
    const previous = key && db.prepare('SELECT * FROM requests WHERE key = ?').get(key);
    if (previous && previous.fingerprint !== fingerprint) {
      throw new HttpError(409, 'This request key has already been used for a different change.');
    }
    const result = previous ? [previous.status, JSON.parse(previous.result)] : mutate(db, method, path, body);
    if (key && !previous) {
      db.prepare('INSERT INTO requests VALUES (?, ?, ?, ?, ?)').run(
        key, fingerprint, result[0], JSON.stringify(result[1]), Date.now() + 86_400_000
      );
    }
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function mutate(db, method, path, body) {
  if (method === 'PATCH' && path === '/api/profile') {
    const name = string(body.name);
    if (name.length > 50) throw new HttpError(400, 'Use at most 50 characters for your name.');
    db.prepare('UPDATE profile SET name = ? WHERE id = 1').run(name);
    return [200, { name }];
  }
  if (method === 'PUT' && path === '/api/measurements') {
    const date = day(body.day);
    const fields = ['weight', 'sleep', 'mood', 'pulse', 'body_fat', 'height', 'chest', 'waist', 'hip'];
    const limits = [1000, 24, 100, 350, 100, 300, 350, 350, 350];
    const existing = db.prepare('SELECT * FROM measurements WHERE day = ?').get(date);
    const values = fields.map((field, index) => {
      const value = Object.hasOwn(body, field) ? body[field] : existing?.[field];
      if (value === '' || value === null || value === undefined) return null;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > limits[index]) {
        throw new HttpError(400, 'Check your measurement values.');
      }
      return value;
    });
    if (values.every(value => value === null)) throw new HttpError(400, 'Enter at least one measurement.');
    db.prepare(`
      INSERT OR REPLACE INTO measurements (day, weight, sleep, mood, pulse, body_fat, height, chest, waist, hip)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(date, ...values);
    return [200, { saved: true }];
  }
  if (method === 'PUT' && path === '/api/recovery') {
    const title = required(body.title, 120, 'Plan name');
    const start = day(body.start);
    const target = day(body.target);
    const step = string(body.step);
    if (target < start) throw new HttpError(400, 'Choose a target date on or after the start date.');
    if (step.length > 200) throw new HttpError(400, 'Keep your next step to 200 characters.');
    db.prepare('INSERT OR REPLACE INTO recovery_plan VALUES (1, ?, ?, ?, ?)').run(title, start, target, step);
    return [200, { saved: true }];
  }
  if (method === 'DELETE' && path === '/api/recovery') {
    const row = db.prepare('DELETE FROM recovery_plan WHERE id = 1 RETURNING *').get();
    return removed(db, { type: 'recovery', row });
  }
  if (method === 'POST' && path === '/api/entries') {
    const { kind } = body;
    if (!kinds.has(kind)) throw new HttpError(400, 'Choose a supported entry type.');
    const date = day(body.day);
    const label = required(body.label, 120, 'Title');
    const detail = string(body.detail);
    if (detail.length > 1500) throw new HttpError(400, 'Keep your note to 1,500 characters.');
    const result = db.prepare('INSERT INTO entries (kind, day, label, detail) VALUES (?, ?, ?, ?)').run(kind, date, label, detail);
    return [201, { id: result.lastInsertRowid }];
  }
  const plannedMeal = /^\/api\/meal-plan\/(\d+)\/log$/.exec(path);
  if (method === 'POST' && plannedMeal) {
    const planId = Number(plannedMeal[1]);
    const existing = db.prepare('SELECT log_id FROM meal_plan_logs WHERE plan_id = ?').get(planId);
    if (existing) return [200, { id: existing.log_id }];
    const plan = db.prepare("SELECT day, label, detail FROM entries WHERE id = ? AND kind = 'meal_plan'").get(planId);
    if (!plan) throw new HttpError(404, 'This planned meal was removed.');
    const result = db.prepare("INSERT INTO entries (kind, day, label, detail) VALUES ('meal', ?, ?, ?)").run(plan.day, plan.label, plan.detail);
    db.prepare('INSERT INTO meal_plan_logs VALUES (?, ?)').run(planId, result.lastInsertRowid);
    return [201, { id: result.lastInsertRowid }];
  }
  if (method === 'POST' && path === '/api/medicines') {
    const label = required(body.label, 120, 'Medicine name');
    const time = string(body.time);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, 'Choose a valid time.');
    const result = db.prepare('INSERT INTO medicines (label, reminder_time) VALUES (?, ?)').run(label, time);
    return [201, { id: result.lastInsertRowid }];
  }
  const dose = /^\/api\/medicines\/(\d+)\/taken$/.exec(path);
  if (method === 'PUT' && dose) {
    const date = day(body.day);
    const id = Number(dose[1]);
    if (typeof body.taken !== 'boolean') throw new HttpError(400, 'Choose whether the medicine was taken.');
    if (!db.prepare('SELECT 1 FROM medicines WHERE id = ?').get(id)) throw new HttpError(404, 'Medicine not found.');
    if (body.taken) db.prepare('INSERT OR IGNORE INTO doses VALUES (?, ?)').run(id, date);
    else db.prepare('DELETE FROM doses WHERE medicine_id = ? AND day = ?').run(id, date);
    return [200, { taken: body.taken }];
  }
  const entry = /^\/api\/(entries|medicines)\/(\d+)$/.exec(path);
  if (method === 'DELETE' && entry) {
    const type = entry[1];
    const id = Number(entry[2]);
    const links = type === 'entries'
      ? db.prepare('SELECT * FROM meal_plan_logs WHERE plan_id = ? OR log_id = ?').all(id, id)
      : db.prepare('SELECT day FROM doses WHERE medicine_id = ?').all(id);
    const statement = type === 'entries'
      ? 'DELETE FROM entries WHERE id = ? RETURNING *'
      : 'DELETE FROM medicines WHERE id = ? RETURNING *';
    const row = db.prepare(statement).get(id);
    return removed(db, { type, row, links });
  }
  if (method === 'POST' && path === '/api/undo') {
    const saved = db.prepare('DELETE FROM deleted WHERE token = ? AND expires > ? RETURNING snapshot').get(string(body.token), Date.now());
    if (!saved) throw new HttpError(409, 'The undo period has ended.');
    const { type, row, links } = JSON.parse(saved.snapshot);
    if (type === 'recovery') {
      if (db.prepare('SELECT 1 FROM recovery_plan').get()) throw new HttpError(409, 'A newer plan is already saved.');
      db.prepare('INSERT INTO recovery_plan VALUES (1, ?, ?, ?, ?)').run(row.title, row.start_day, row.target_day, row.next_step);
    } else if (type === 'medicines') {
      const medicine = db.prepare('INSERT INTO medicines (label, reminder_time) VALUES (?, ?)').run(row.label, row.reminder_time);
      const dose = db.prepare('INSERT INTO doses VALUES (?, ?)');
      for (const link of links) dose.run(medicine.lastInsertRowid, link.day);
    } else {
      const restored = db.prepare('INSERT INTO entries (kind, day, label, detail) VALUES (?, ?, ?, ?)').run(row.kind, row.day, row.label, row.detail);
      for (const link of links) {
        const planId = link.plan_id === row.id ? restored.lastInsertRowid : link.plan_id;
        const logId = link.log_id === row.id ? restored.lastInsertRowid : link.log_id;
        db.prepare(`
          INSERT OR IGNORE INTO meal_plan_logs
          SELECT p.id, l.id FROM entries p, entries l WHERE p.id = ? AND l.id = ?
            AND p.kind = 'meal_plan' AND l.kind = 'meal' AND p.day = l.day
            AND p.label = l.label AND p.detail = l.detail
        `).run(planId, logId);
      }
    }
    return [200, { restored: true }];
  }
  throw new HttpError(404, 'This API endpoint does not exist.');
}

async function handle(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (!permittedHosts.has(req.headers.host)) throw new HttpError(403, 'Use the local SanaCare address.');
  const origin = req.headers.origin;
  const expectedOrigin = publicOrigin || `http://${req.headers.host}`;
  if (origin && origin !== expectedOrigin) throw new HttpError(403, 'Open SanaCare directly in your browser.');
  const url = new URL(req.url, expectedOrigin);
  const path = url.pathname;
  const method = req.method;
  const site = req.headers['sec-fetch-site'];
  if (method !== 'GET' && site && site !== 'same-origin') {
    throw new HttpError(403, 'Open SanaCare directly in your browser.');
  }

  if (method === 'GET' && staticFiles.has(path)) {
    const [file, type] = staticFiles.get(path);
    let data = await readFile(resolve(root, 'frontend', file));
    if (file === 'index.html') {
      data = data.toString('utf8').replaceAll('__ORIGIN__', url.origin);
    }
    res.writeHead(200, { 'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type, 'Cache-Control': 'no-store' });
    res.end(data);
    return;
  }
  if (method === 'GET' && path === '/api/health') return json(res, 200, { status: 'ok', aiEnabled });
  if (method === 'GET' && path === '/api/session') {
    const current = accounts.session(req);
    return json(res, 200, { account: current ? { email: current.email, tabKey: current.tabKey } : null });
  }
  if (method === 'POST' && path === '/api/forgot-password') {
    const body = await readJson(req, 4096);
    await accounts.requestReset(body.email);
    return json(res, 200, { message: 'If that account exists, a recovery email will be sent.' });
  }
  if (method === 'POST' && path === '/api/reset-password') {
    const body = await readJson(req, 4096);
    await accounts.resetPassword(body.token, body.password);
    return json(res, 200, { message: 'Password updated. Sign in with your new password.' });
  }
  if (method === 'POST' && ['/api/register', '/api/login'].includes(path)) {
    const body = await readJson(req, 4096);
    const create = path === '/api/register';
    return json(res, create ? 201 : 200, { account: await accounts.login(req, res, body, create) });
  }
  if (!path.startsWith('/api/')) throw new HttpError(404, 'This page does not exist.');

  const account = accounts.requireSession(req);
  if (method === 'POST' && path === '/api/logout') {
    accounts.logout(req, res);
    return json(res, 200, { signedOut: true });
  }
  if (method === 'GET' && path === '/api/dashboard') {
    const date = day(url.searchParams.get('day'));
    return json(res, 200, withRecords(account, db => dashboard(db, date)));
  }
  if (method === 'POST' && path === '/api/assistant') {
    const body = await readJson(req, 7_100_000);
    accounts.requireSession(req);
    const mode = string(body.mode);
    if (!['chat', 'symptom', 'photo'].includes(mode)) throw new HttpError(400, 'Choose a valid assistant mode.');
    const message = mode === 'photo' && !body.message ? '' : required(body.message, 1500, 'Message');
    const image = mode === 'photo' && body.sendToAI === true ? string(body.image) : '';
    if (body.sendToAI === true && !aiEnabled) throw new HttpError(409, 'Set an OpenAI key to enable AI replies.');
    if (mode === 'photo' && body.sendToAI === true) verifyPhoto(image);
    const history = mode !== 'photo' && Array.isArray(body.history) ? body.history.slice(-8).map(item => ({
      role: item?.role === 'assistant' ? 'assistant' : 'user',
      content: required(item?.content, 3500, 'Chat history'),
    })) : [];
    try {
      return json(res, 200, await answer({ message, mode, image, history, sendToAI: body.sendToAI === true }));
    } catch (error) {
      console.error('Assistant request failed:', error.message);
      throw new HttpError(502, 'The AI service is unavailable. Check your key, model, and connection, or switch to Local guide.');
    }
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const key = req.headers['idempotency-key'];
    if (key !== undefined && !/^[a-zA-Z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, 'Invalid request key.');
    const body = method === 'DELETE' || (method === 'POST' && path.startsWith('/api/meal-plan/'))
      ? {} : await readJson(req);
    accounts.requireSession(req);
    const [status, data] = withRecords(account, db => commitWrite(db, method, path, body, key));
    return json(res, status, data);
  }
  throw new HttpError(404, 'This page or API endpoint does not exist.');
}

const server = createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!(error instanceof HttpError)) console.error(error.message);
    if (!res.headersSent && !res.destroyed) {
      json(res, error.status || 500, { error: error.status ? error.message : 'SanaCare could not finish that request.' });
    }
  });
});
server.listen(port, publicOrigin ? '0.0.0.0' : '127.0.0.1', () => console.log('SanaCare server is running.'));
