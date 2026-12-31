import test from 'node:test'; import assert from 'node:assert/strict';
import { live, start, pay, until, id, AG, SUP, BILL, BILL2, BPAID, BUSD, BVOID, BORG2, COST, ORG, BERLIN, EMP, FIELD } from './helpers.js';
const give = (o = {}) => ({ id: id(), date: '2026-12-20', method: 'cash', amount: 10000, agent: SUP, office: BERLIN, note: '', bills: [{ id: BILL, amount: 10000 }], ...o });
const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex');

test('only counterparties we owe are offered, with their unpaid invoices oldest first', async t => {
  const a = await live(t), alex = await a.as('alex');
  assert.deepEqual((await alex('creditors')).j.agents, [{ id: SUP, name: 'Поставщик', due: 111000, count: 3 }]);
  const r = (await alex('bills?agent=' + SUP)).j; assert.deepEqual(r.bills.map(b => [b.name, b.order, b.due]), [['V-1', 'PO-V-1', 30000], ['V-2', 'PO-V-2', 80000], ['V-3', 'PO-V-3', 1000]]); assert.deepEqual([r.hidden, r.balance], [1, 90000]);
  a.m.owed = null; assert.equal((await alex('bills?agent=' + SUP)).j.balance, null); // the overall balance is not needed to pay
});
test('payment to a counterparty: outgoing payment linked to the invoices, balance goes down', async t => {
  const a = await live(t), alex = await a.as('alex'), file = id(); await alex('payments', pay({ amount: 50000, orders: [{ id: (await alex('orders?agent=' + AG)).j.orders[0].id, amount: 50000 }] }));
  assert.equal((await alex.put(file, PNG, 'image/png')).s, 200);
  const p = give({ amount: 40000, note: 'courier', bills: [{ id: BILL, amount: 30000 }, { id: BILL2, amount: 10000 }], files: [file] }), r = await alex('payouts', p); assert.equal(r.j.ms.status, 'sent');
  const d = a.m.outs[0]; assert.equal(a.m.docs.length, 1); assert.deepEqual([d.syncId, d.sum, d.applicable, d.moment, d.description, d.state], [p.id, 40000, true, '2026-12-20 12:00:00', 'CASH. courier', undefined]);
  assert.deepEqual(d.operations.map(o => [o.meta.type, o.meta.href.split('/').pop(), o.linkedSum]), [['invoicein', BILL, 30000], ['invoicein', BILL2, 10000]]);
  assert.ok(d.expenseItem.meta.href.endsWith(COST)); assert.ok(d.organization.meta.href.endsWith(ORG)); assert.ok(d.owner.meta.href.endsWith(EMP)); assert.ok(d.agent.meta.href.endsWith(SUP)); assert.ok(d.attributes[0].meta.href.endsWith('paymentout/metadata/attributes/' + FIELD));
  await until(() => a.m.files.some(f => f.doc === d.id));
  const cash = (await alex('balances')).j.purses[0]; assert.deepEqual([cash.received, cash.paid, cash.held], [50000, 40000, 10000]);
  assert.deepEqual((await alex('bills?agent=' + SUP)).j.bills.map(b => [b.name, b.due]), [['V-2', 70000], ['V-3', 1000]]);
  await alex('payouts', p); assert.equal(a.m.outs.length, 1); assert.equal((await alex('payouts', { ...p, amount: 1 })).j.error, 'already_saved');
  assert.equal((await alex(`payments/${p.id}/handovers`, { id: id(), party_id: 1, amount: 1, date: '2026-12-21' })).s, 400);
  const same = o => alex('similar?' + new URLSearchParams({ agent: SUP, amount: 40000, date: '2026-12-21', ...o })); assert.equal((await same({ out: 1 })).j.length, 1); assert.equal((await same({})).j.length, 0);
  await alex('payouts', give({ method: 'card' })).then(r => assert.equal(r.j.error, 'bill_paid')); await alex('payouts', give({ method: 'card', bills: [{ id: BILL2, amount: 10000 }] })); assert.equal(a.m.outs[1].description, 'paid from alex card');
  assert.equal((await alex('balances')).j.purses[1].held, -10000);
});
test('wrong payments to counterparties are refused and nothing is sent', async t => {
  const a = await live(t), alex = await a.as('alex'), bad = async (o, code) => assert.equal((await alex('payouts', give(o))).j.error, code);
  await bad({ method: 'cheque' }, 'source'); await bad({ agent: id() }, 'creditor'); await bad({ office: '' }, 'office'); await bad({ amount: 0 }, 'amount'); await bad({ date: '2099-01-01' }, 'future'); await bad({ bills: [] }, 'unlinked_bills'); await bad({ amount: 9000 }, 'over_bills');
  await bad({ agent: AG }, 'bill'); for (const b of [BUSD, BVOID, id()]) await bad({ bills: [{ id: b, amount: 10000 }] }, 'bill'); await bad({ bills: [{ id: BPAID, amount: 10000 }] }, 'bill_paid'); await bad({ amount: 30001, bills: [{ id: BILL, amount: 30001 }] }, 'bill_paid'); await bad({ bills: [{ id: BILL, amount: 9500 }, { id: BORG2, amount: 500 }] }, 'mixed_org');
  assert.equal(a.m.posts, 0);
});
test('lost answer, refusal and deletion work for outgoing payments too', async t => {
  const a = await live(t, { CHECK_SECONDS: '0.2' }), alex = await a.as('alex'), one = async i => (await alex('payments')).j.payments.find(p => p.id === i); a.m.mode = 'lost';
  const p = give(); await alex('payouts', p); await until(async () => (await one(p.id)).ms.status === 'sent'); assert.equal(a.m.outs.length, 1); assert.equal((await one(p.id)).out, true);
  a.m.mode = 'refuse'; const q = give(); assert.equal((await alex('payouts', q)).j.ms.status, 'error'); assert.equal((await alex('creditors')).j.agents[0].due, 91000); // still set aside
  assert.equal((await alex(`payments/${q.id}/remove`, {})).s, 200); assert.equal((await alex('creditors')).j.agents[0].due, 101000);
  a.m.outs[0].deleted = '2026-12-30 13:16:51.192'; await until(async () => (await alex('gone')).j.count === 1); assert.equal((await one(p.id)).ms.gone, 'deleted');
});
test('practice mode has made-up suppliers', async t => {
  const a = await start(t), alex = await a.as('alex'), s = (await alex('creditors')).j.agents[0], b = (await alex('bills?agent=' + s.id)).j.bills[0];
  assert.equal((await alex('payouts', give({ agent: s.id, office: 'berlin', bills: [{ id: b.id, amount: 10000 }] }))).j.ms.status, 'practice');
});
