import test from 'node:test'; import assert from 'node:assert/strict'; import { spawnSync } from 'node:child_process'; import { readdirSync } from 'node:fs'; import { join } from 'node:path';
import { live, fake, start, pay, until, connect, newDb, temp, id, OLD } from './helpers.js'; import { openDb, STEPS } from '../db.js';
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
  const back = cli(empty, 'restore', file); assert.equal(back.code, 0, back.text); assert.match(back.text, /1 payments, 1 handovers, 0 expenses, 0 moves, 1 proofs/);
  assert.equal(cli(empty, 'restore', file).code, 1); // never over existing records
  const b = await start(t, { ...empty, NO_LOGIN: 'alex' }), get = async x => (await fetch(`http://localhost:${new URL(b.base).port}/api/${x}`)).json(); assert.deepEqual([await get('payments'), await get('balances')], before);
  const n = await connect(empty.DATABASE_URL); t.after(() => n.end()); assert.equal((await n.query("INSERT INTO parties(name) VALUES('next') RETURNING id")).rows[0].id, 13); // new numbers go on after the old ones
  assert.equal(cli({ ...a.env, DATABASE_URL: '' }).code, 1);
});
