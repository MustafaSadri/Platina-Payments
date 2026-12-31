import test from 'node:test'; import assert from 'node:assert/strict'; import net from 'node:net';
import { live, start, pay, until, connect, newDb, OLD, NEW } from './helpers.js';
const small = o => pay({ amount: 1000, orders: [{ id: OLD, amount: 1000 }], ...o });

test('two copies of the app at once: each payment reaches MoySklad once, and no order is paid twice', async t => {
  const a = await live(t), alex = await a.as('alex'), b = await start(t, { ...a.env, NO_LOGIN: 'alex' });
  const say = async (path, body) => { const x = await fetch(`http://localhost:${new URL(b.base).port}/api/${path}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { s: x.status, j: await x.json() }; };
  const l = Array.from({ length: 8 }, () => pay({ amount: 5000, orders: [{ id: NEW, amount: 5000 }] })); await Promise.all(l.flatMap((p, i) => i % 2 ? [alex('payments', p)] : [say('payments', p), alex('payments', p)])); // some are even sent to both
  await until(async () => (await alex('payments')).j.payments.filter(p => p.ms.status === 'sent').length === 8); assert.equal(a.m.posts, 8);
  // 70 000 is left on the old order. Two people save 50 000 at the same moment while MoySklad refuses, so the money stays reserved.
  a.m.mode = 'refuse'; const r = await Promise.all([alex, say].map(f => f('payments', pay({ amount: 50000, orders: [{ id: OLD, amount: 50000 }] })))); assert.deepEqual(r.map(x => x.s).sort(), [200, 400]); assert.equal(r.find(x => x.s === 400).j.error, 'order_paid');
});
test('database asleep, cut off or unreachable: a clear answer, and it goes on by itself', async t => {
  const real = new URL(await newDb()), socks = new Set(); let up = true;
  const gate = net.createServer(s => { if (!up) return s.destroy(); const o = net.connect(real.port, '127.0.0.1'); socks.add(s); for (const x of [s, o]) x.on('error', () => {}).on('close', () => { s.destroy(); o.destroy(); }); s.pipe(o).pipe(s); }); await new Promise(ok => gate.listen(0, '127.0.0.1', ok)); t.after(() => { gate.close(); socks.forEach(s => s.destroy()); });
  const through = new URL(real); through.port = gate.address().port; const a = await live(t, { DATABASE_URL: through.href, NO_LOGIN: 'alex' }), alex = await a.as('alex'), p = small();
  socks.forEach(s => s.destroy()); assert.equal((await alex('payments')).s, 200); // connections closed while nobody was looking
  up = false; socks.forEach(s => s.destroy()); const r = await alex('payments', p); assert.deepEqual([r.s, r.j.error], [503, 'db_down']); assert.equal(a.m.posts, 0);
  up = true; assert.equal((await alex('payments', p)).j.ms.status, 'sent'); assert.equal((await alex('payments', p)).j.ms.status, 'sent'); assert.equal(a.m.posts, 1); assert.equal((await alex('payments')).j.total, 1);
});
test('when nothing happens the database is left alone', async t => {
  const a = await live(t), alex = await a.as('alex'); await alex('payments', small()); await new Promise(ok => setTimeout(ok, 1500));
  const c = await connect(a.env.DATABASE_URL); t.after(() => c.end()); const last = async () => (await c.query('SELECT MAX(query_start)::text x FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()')).rows[0].x;
  const x = await last(); assert.ok(x); await new Promise(ok => setTimeout(ok, 12000)); assert.equal(await last(), x);
});
