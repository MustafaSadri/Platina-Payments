import test from 'node:test'; import assert from 'node:assert/strict'; import { spawnSync } from 'node:child_process'; import { existsSync, readdirSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'; import { join } from 'node:path';
import { live, fake, start, pay, until, connect, newDb, temp, id, OLD, AG, BERLIN } from './helpers.js'; import { openDb, STEPS } from '../db.js';
const small = o => pay({ amount: 1000, orders: [{ id: OLD, amount: 1000 }], ...o }), PNG = Buffer.from('89504e470d0a1a0a0001ff00', 'hex'), SRV = join(import.meta.dirname, '..', 'server.js');
const cli = (env, ...a) => { const r = spawnSync(process.execPath, [SRV, ...a], { env, encoding: 'utf8', timeout: 30000 }); return { code: r.status, text: r.stdout + r.stderr }; };


test('saved records and proofs survive restarts, a new computer and new tables', async t => {
  const m = await fake(); t.after(m.stop); const url = await newDb(), env = { MOYSKLAD_TOKEN: 'tok', MOYSKLAD_URL: m.url, DATABASE_URL: url, NO_LOGIN: 'alex' };
  let a = await start(t, { ...env, NO_LOGIN: '' }), alex = await a.as('alex'); const f = id(), p = small({ handovers: [{ id: id(), party_id: 1, amount: 400 }], files: [f] });
  await alex.put(f, PNG, 'image/png'); await alex('payments', p); await alex('expenses', { id: id(), method: 'cash', amount: 100, date: '2026-12-20', what: 'taxi' });
  await until(async () => (await alex('payments')).j.payments[0].files[0].status === 'sent');
  const before = [(await alex('payments')).j, (await alex('balances')).j, (await alex('expenses')).j]; a.p.kill();
  STEPS.push('ALTER TABLE payments ADD COLUMN later TEXT; CREATE TABLE singh(id TEXT)'); // the next version of the app
  try { const db = await openDb(url); await db.close(); } finally { STEPS.pop(); }
  // A step that fails is undone completely.
  STEPS.push('SELECT 1', 'CREATE TABLE half(id TEXT); SELECT broken'); try { await assert.rejects(openDb(url)); } finally { STEPS.splice(-2); }
  const c = await connect(url); t.after(() => c.end()); assert.equal((await c.query("SELECT to_regclass('half') x")).rows[0].x, null);
  for (let i = 0; i < 3; i++) { // each time with an empty disk, as after a redeploy
    a = await start(t, { ...env, DATA_DIR: temp() });
    const get = async x => (await fetch(`http://localhost:${new URL(a.base).port}/api/${x}`)).json();
    assert.deepEqual([await get('payments'), await get('balances'), await get('expenses')], before);
    assert.ok(Buffer.from(await (await fetch(`http://localhost:${new URL(a.base).port}/api/files/${f}`)).arrayBuffer()).equals(PNG)); a.p.kill();
  }
  assert.equal(m.s.posts, 1);
});
test('the database itself refuses to delete money records', async t => {
  const a = await live(t), alex = await a.as('alex'), f = id(), p = small({ handovers: [{ id: id(), party_id: 1, amount: 400 }], files: [f] }); await alex.put(f, PNG, 'image/png'); await alex('payments', p);
  const c = await connect(a.env.DATABASE_URL); t.after(() => c.end());
  for (const x of ['payments', 'payment_orders', 'handovers', 'expenses', 'audit', 'files', 'file_data']) { await assert.rejects(c.query('DELETE FROM ' + x), /never deleted/, x); await assert.rejects(c.query(`TRUNCATE ${x} CASCADE`), /never deleted/, x); }
  await assert.rejects(c.query('DELETE FROM users')); await assert.rejects(c.query('DELETE FROM parties')); assert.equal((await alex('payments')).j.total, 1);
});
test('an empty database opened by mistake stops the app; a copy can be put back', async t => {
  const a = await live(t), alex = await a.as('alex'), f = id(), p = small({ files: [f], note: 'Привет "q" \\ 😀', handovers: [{ id: id(), party_name: 'Рамеш', amount: 5 }] }); await alex.put(f, PNG, 'image/png'); await alex('payments', p);
  const made = cli(a.env, 'backup'); assert.equal(made.code, 0, made.text); const file = join(a.env.DATA_DIR, 'backups', readdirSync(join(a.env.DATA_DIR, 'backups')).find(x => x.endsWith('.json.gz')));
  const before = [(await alex('payments')).j, (await alex('balances')).j]; a.p.kill();
  const empty = { ...a.env, DATABASE_URL: await newDb() }, r = cli(empty); assert.equal(r.code, 1); assert.match(r.text, /This database is empty/);
  const back = cli(empty, 'restore', file); assert.equal(back.code, 0, back.text); assert.match(back.text, /1 payments, 1 handovers, 0 expenses, 1 proofs/);
  assert.equal(cli(empty, 'restore', file).code, 1); // never over existing records
  const b = await start(t, { ...empty, NO_LOGIN: 'alex' }), get = async x => (await fetch(`http://localhost:${new URL(b.base).port}/api/${x}`)).json(); assert.deepEqual([await get('payments'), await get('balances')], before);
  const n = await connect(empty.DATABASE_URL); t.after(() => n.end()); assert.equal((await n.query("INSERT INTO parties(name) VALUES('next') RETURNING id")).rows[0].id, 4); // new numbers go on after the old ones
  assert.equal(cli({ ...a.env, DATABASE_URL: '' }).code, 1);
});
test('the old database file is moved once, exactly, and kept', async t => {
  const { default: Database } = await import('better-sqlite3'); const dir = temp(), pid = id(), f = id(); mkdirSync(join(dir, 'proofs')); writeFileSync(join(dir, 'proofs', f), PNG);
  const l = new Database(join(dir, 'payments.db')); l.exec(`PRAGMA journal_mode=WAL; CREATE TABLE users(id INTEGER PRIMARY KEY, login TEXT, name TEXT, role TEXT, hash TEXT, active INTEGER); INSERT INTO users VALUES(1,'alex','Alex','cashier','x:y',1);
    CREATE TABLE parties(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO parties VALUES(1,'Yogesh'),(2,'Gurmeet ji'),(5,'Рамеш');
    CREATE TABLE payments(id TEXT PRIMARY KEY, practice INTEGER, user_id INTEGER, date TEXT, method TEXT, amount INTEGER, agent_id TEXT, agent_name TEXT, org_id TEXT, office_id TEXT, office_name TEXT, note TEXT, created_at TEXT, cancelled_at TEXT, ms_status TEXT, ms_id TEXT, ms_name TEXT, ms_error TEXT, ms_links TEXT, ms_attempts INTEGER, ms_next INTEGER, usdt INTEGER, rate REAL, holder TEXT, out INTEGER);
    INSERT INTO payments VALUES('${pid}',0,1,'2026-12-20','usdt',3037785873,'${AG}','ООО Клиент','o','${BERLIN}','Berlin Office','n','2026-12-20T10:00:00.000Z',NULL,'sent','m1','00585',NULL,'[]',1,0,34208174,88.803,'Alex wallet',0);
    CREATE TABLE payment_orders(payment_id TEXT, order_id TEXT, name TEXT, amount INTEGER, PRIMARY KEY(payment_id,order_id)); INSERT INTO payment_orders VALUES('${pid}','z','B',3037785872),('${pid}','a','A',1);
    CREATE TABLE files(id TEXT PRIMARY KEY, user_id INTEGER, payment_id TEXT, name TEXT, type TEXT, size INTEGER, created_at TEXT, ms_status TEXT, ms_error TEXT, ms_attempts INTEGER, ms_next INTEGER); INSERT INTO files VALUES('${f}',1,'${pid}','p.png','image/png',12,'2026-12-20T10:00:00.000Z','sent',NULL,1,0);
    CREATE TABLE audit(id INTEGER PRIMARY KEY, at TEXT, user_id INTEGER, action TEXT, ref TEXT, detail TEXT); INSERT INTO audit VALUES(9,'t',1,'payment','${pid}',NULL);`); l.close();
  const url = await newDb(), env = { ...process.env, NO_ENV_FILE: '1', DATABASE_URL: url, DATA_DIR: dir, MOYSKLAD_TOKEN: '', NO_LOGIN: '', HOST: '' };
  const open = new Database(join(dir, 'payments.db')), first = cli(env, 'backup'); assert.equal(first.code, 1); assert.match(first.text, /still open in another window/); open.close(); // the old app is still running
  const r = cli(env, 'backup'); assert.equal(r.code, 0, r.text); assert.match(r.text, /compared: 1 payments, 0 handovers, 0 expenses, 1 proofs/); assert.ok(!existsSync(join(dir, 'payments.db')) && existsSync(join(dir, 'payments-before-neon.db')));
  const c = await connect(url); t.after(() => c.end()); const p = (await c.query('SELECT * FROM payments')).rows[0]; assert.deepEqual([p.amount, p.usdt, p.rate, p.holder, p.agent_name], [3037785873, 34208174, 88.803, 'Alex wallet', 'ООО Клиент']);
  assert.deepEqual((await c.query('SELECT name FROM payment_orders ORDER BY n')).rows.map(x => x.name), ['B', 'A']); assert.ok((await c.query('SELECT bytes FROM file_data')).rows[0].bytes.equals(PNG));
  assert.doesNotMatch(cli(env, 'backup').text, /Moved/);
  const late = new Database(join(dir, 'payments-before-neon.db')); late.prepare('UPDATE payments SET id=?').run(id()); late.close(); renameSync(join(dir, 'payments-before-neon.db'), join(dir, 'payments.db')); // an old file with something new in it is never put aside
  assert.match(cli(env, 'backup').text, /not in the new database/); assert.ok(existsSync(join(dir, 'payments.db')));
});
