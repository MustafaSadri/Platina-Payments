import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, until, id, AG, OLD, NEW, INV, VIRT, FIELD, STATE, EMP } from './helpers.js';
const adj = (o = {}) => pay({ method: 'adjust', note: 'discount 5%', ...o });

test('adjustment: incoming payment with the checkbox, linked to the invoice, no balance changes', async t => {
  const a = await live(t), alex = await a.as('alex'), before = (await alex('balances')).j, p = adj({ amount: 70000, orders: [{ id: OLD, amount: 10000 }, { id: NEW, amount: 60000 }] });
  assert.equal((await alex('payments', p)).j.ms.status, 'sent'); const d = a.m.docs[0];
  assert.deepEqual([d.sum, d.description], [70000, 'discount 5%']); assert.deepEqual(d.operations.map(o => [o.meta.href.split('/').pop(), o.linkedSum]), [[OLD, 10000], [INV, 60000]]);
  assert.equal(d.attributes.length, 2); assert.ok(d.attributes[0].meta.href.endsWith(FIELD)); assert.ok(d.attributes[1].meta.href.endsWith(VIRT)); assert.equal(d.attributes[1].value, true); assert.ok(d.state.meta.href.endsWith(STATE)); assert.ok(d.owner.meta.href.endsWith(EMP));
  assert.deepEqual((await alex('balances')).j, before); assert.equal((await alex('orders?agent=' + AG)).j.orders[0].due, 60000);
  await alex('payments', pay()); assert.ok(!a.m.docs[1].attributes.some(x => x.meta.href.endsWith(VIRT))); // real money is never marked
  const l = (await alex('payments?kind=adjust')).j; assert.deepEqual([l.total, l.amount, l.payments[0].method], [1, 70000, 'adjust']); assert.equal((await alex('payments')).j.total, 1);
  assert.equal((await alex(`payments/${p.id}/handovers`, { id: id(), party_id: 1, amount: 1, date: '2026-12-21' })).s, 400);
});
test('an adjustment needs a reason and links, and its checkbox in MoySklad', async t => {
  const a = await live(t); a.m.noVirtual = true; const alex = await a.as('alex'), bad = async (o, code) => assert.equal((await alex('payments', adj(o))).j.error, code);
  await bad({ note: '' }, 'reason'); await bad({ note: '  a ' }, 'reason'); await bad({ orders: [] }, 'unlinked'); await bad({ handovers: [{ id: id(), party_id: 1, amount: 1 }] }, 'invalid');
  const r = (await alex('payments', adj())).j.ms; assert.equal(r.status, 'error'); assert.match(r.error, /Virtual Adjustment Payment/); assert.equal(a.m.posts, 0);
});
test('a deleted adjustment gives a warning, but is not counted in balances', async t => {
  const a = await live(t, { CHECK_SECONDS: '0.2' }), alex = await a.as('alex'); await alex('payments', adj()); a.m.docs[0].deleted = '2026-12-30 10:00:00.000';
  await until(async () => (await alex('gone')).j.count === 1); assert.deepEqual((await alex('gone')).j, { count: 1, amount: 10000, counted: 0 }); assert.equal((await alex('payments?gone=1')).j.total, 1);
});
