import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, until, OLD, NEW, AG } from './helpers.js';
const status = async (alex, id) => (await alex('payments')).j.payments.find(p => p.id === id).ms;

test('answer lost after MoySklad saved it: found again, not created twice', async t => {
  const a = await live(t), alex = await a.as('alex'), p = pay(); a.m.mode = 'lost';
  assert.equal((await alex('payments', p)).j.ms.status, 'queued'); await until(async () => (await status(alex, p.id)).status === 'sent'); assert.equal(a.m.posts, 1); assert.equal(a.m.docs.length, 1);
});
test('refused by MoySklad: the reason is shown, then retried or removed', async t => {
  const a = await live(t), alex = await a.as('alex'), p = pay({ amount: 70000, orders: [{ id: OLD, amount: 70000 }] }), q = pay({ orders: [{ id: NEW, amount: 10000 }] }); a.m.mode = 'refuse';
  assert.deepEqual((await alex('payments', p)).j.ms, { status: 'error', name: null, error: 'Не хватает прав' });
  assert.ok(!(await alex('orders?agent=' + AG)).j.orders.some(o => o.id === OLD)); // still reserved while it is unsettled
  await alex('payments', q); assert.equal((await alex(`payments/${q.id}/remove`, {})).s, 200); assert.equal((await alex('balances')).j.purses[0].received, 70000);
  a.m.mode = 'ok'; assert.equal((await alex(`payments/${p.id}/retry`, {})).j.ms.status, 'sent'); assert.equal((await alex(`payments/${p.id}/remove`, {})).j.error, 'not_deleted'); assert.equal(a.m.docs.length, 1);
});
test('MoySklad down: customers used before are offered, nothing is half saved', async t => {
  const a = await live(t), alex = await a.as('alex'); await alex('agents?q='); a.m.mode = 'down';
  const r = (await alex('agents?q=' + encodeURIComponent('клиент'))).j; assert.equal(r.offline, true); assert.equal(r.agents.length, 1);
  assert.equal((await alex('orders?agent=' + AG)).j.error, 'ms_down'); assert.equal((await alex('payments', pay())).j.error, 'ms_down'); assert.equal((await alex('payments')).j.total, 0);
});
