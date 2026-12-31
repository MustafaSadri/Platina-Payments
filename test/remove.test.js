import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, until, id, SUP, BILL, BERLIN } from './helpers.js';

test('a payment deleted in MoySklad can be removed here, with its handovers', async t => {
  const a = await live(t, { CHECK_SECONDS: '0.2' }), alex = await a.as('alex'), bob = await a.as('bob'), p = pay({ handovers: [{ id: id(), party_id: 1, amount: 4000 }] }), q = pay();
  const g = { id: id(), date: '2026-12-20', method: 'cash', amount: 3000, agent: SUP, office: BERLIN, note: '', bills: [{ id: BILL, amount: 3000 }] };
  await alex('payments', p); await alex('payments', q); await alex('payouts', g); const cash = async () => (await alex('balances')).j.purses[0], drop = (x, who = alex) => who(`payments/${x.id}/remove`, {});
  assert.equal((await drop(p)).j.error, 'not_deleted'); assert.equal((await cash()).held, 13000);
  a.m.docs[0].deleted = a.m.outs[0].deleted = '2026-12-30 10:00:00.000'; await until(async () => (await alex('gone')).j.count === 2);
  assert.equal((await drop(p, bob)).s, 404); a.m.mode = 'down'; assert.equal((await drop(p)).j.error, 'ms_down'); a.m.mode = 'ok';
  assert.equal((await drop(p)).s, 200); assert.equal((await drop(p)).j.error, 'cancelled'); let c = await cash(); assert.deepEqual([c.received, c.handed, c.paid, c.held], [10000, 0, 3000, 7000]);
  assert.equal((await drop(g)).s, 200); c = await cash(); assert.deepEqual([c.paid, c.held], [0, 10000]);
  assert.equal((await alex('gone')).j.count, 0); assert.deepEqual((await alex('payments')).j.payments.map(x => x.id), [q.id]); assert.equal(a.m.docs.length, 2);
});
test('restored or only un-posted in MoySklad: it cannot be removed here', async t => {
  const a = await live(t, { CHECK_SECONDS: '100' }), alex = await a.as('alex'), p = pay(); await alex('payments', p); const drop = async () => (await alex(`payments/${p.id}/remove`, {})).j.error;
  a.m.docs[0].applicable = false; assert.equal(await drop(), 'not_deleted'); a.m.docs[0].applicable = true; assert.equal(await drop(), 'not_deleted'); assert.equal((await alex('payments')).j.total, 1);
});
