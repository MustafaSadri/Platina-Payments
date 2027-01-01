import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, until, id, OLD, NEW, AG, INV, BERLIN, SUP, BILL, BILL2 } from './helpers.js';
const ok = async r => { const x = await r; assert.equal(x.s, 200, JSON.stringify(x.j)); return x.j; }, bad = async (r, code) => assert.equal((await r).j.error, code), links = d => d.operations.map(o => [o.meta.type, o.meta.href.split('/').pop(), o.linkedSum]);
const change = (p, o) => { const { id: x, handovers, ...b } = p; return { ...b, v: 0, edit: id(), ...o }; };

test('a changed payment changes the same payment in MoySklad, with its links', async t => {
  const a = await live(t, { ADMIN: '1' }), alex = await a.as('alex'), mus = await a.as('mus'), p = pay({ amount: 70000, orders: [{ id: OLD, amount: 70000 }], handovers: [{ id: id(), party_id: 1, amount: 20000 }] }); await ok(alex('payments', p)); // pays the old order in full
  const list = (await ok(alex(`orders?agent=${AG}&edit=${p.id}`))).orders; assert.deepEqual(list.slice(0, 2).map(o => [o.name, o.due]), [['SO-1', 70000], ['SO-2', 100000]]);
  const b = change(p, { amount: 90000, note: 'second try', date: '2026-12-21', orders: [{ id: OLD, amount: 20000 }, { id: NEW, amount: 70000 }] }); assert.equal((await ok(alex(`payments/${p.id}/edit`, b))).ms.status, 'sent');
  const d = a.m.docs[0]; assert.deepEqual([a.m.posts, a.m.puts, a.m.docs.length, d.sum, d.description, d.moment], [1, 1, 1, 90000, 'CASH. second try', '2026-12-21 12:00:00']); assert.deepEqual(links(d), [['customerorder', OLD, 20000], ['invoiceout', INV, 60000], ['customerorder', NEW, 10000]]);
  await ok(alex(`payments/${p.id}/edit`, b)); assert.equal(a.m.puts, 1); // the same click twice
  const now = (await ok(alex('payments'))).payments[0]; assert.deepEqual([now.amount, now.v, now.orders.map(o => o.amount)], [90000, 1, [20000, 70000]]); assert.equal((await alex('balances')).j.purses[0].held, 70000);
  await bad(alex(`payments/${p.id}/edit`, change(p, { amount: 90000 })), 'changed'); await bad(mus(`payments/${p.id}/edit`, { ...b, edit: id(), v: 1 }), 'nochange'); await bad(alex(`payments/${p.id}/edit`, change(p, { v: 1, amount: 10000, orders: [{ id: OLD, amount: 10000 }] })), 'below_handed');
  // Mustafa can change it too; an order that is taken off is gone from the payment here and there.
  await ok(mus(`payments/${p.id}/edit`, { ...b, edit: id(), v: 1, amount: 50000, orders: [{ id: NEW, amount: 50000 }] })); assert.deepEqual(links(d), [['invoiceout', INV, 50000]]); assert.deepEqual((await ok(alex('payments'))).payments[0].orders.map(o => o.name), ['SO-2']);
  const h = await ok(mus('history?ref=' + p.id)); assert.deepEqual(h.map(x => [x.by, x.action]), [['Alex', 'payment'], ['Alex', 'edit'], ['Mustafa', 'edit']]); assert.deepEqual(h[2].detail.amount, [90000, 50000]); assert.equal((await alex('orders?agent=' + AG)).j.orders[0].due, 70000);
});
test('an edit is checked like a new payment, and a lost or refused answer does no harm', async t => {
  const a = await live(t), alex = await a.as('alex'), bob = await a.as('bob'), p = pay(), go = o => alex(`payments/${p.id}/edit`, change(p, o)); await ok(alex('payments', p));
  await bad(go({ amount: 20000 }), 'unlinked'); await bad(go({ amount: 70001, orders: [{ id: OLD, amount: 70001 }] }), 'order_paid'); await bad(go({ method: 'adjust', note: 'abc' }), 'method'); assert.equal((await bob(`payments/${p.id}/edit`, change(p, { note: 'x' }))).s, 404); assert.equal(a.m.puts, undefined);
  a.m.mode = 'lost'; assert.equal((await ok(go({ note: 'one' }))).ms.status, 'queued'); await until(async () => (await alex('payments')).j.payments[0].ms.status === 'sent'); assert.equal(a.m.docs[0].description, 'CASH. one'); assert.equal(a.m.docs.length, 1);
  a.m.mode = 'refuse'; const r = await ok(go({ v: 1, note: 'two' })); assert.deepEqual([r.ms.status, r.ms.error], ['error', 'Нельзя изменить']); await bad(alex(`payments/${p.id}/remove`, {}), 'not_deleted');
  a.m.mode = 'ok'; assert.equal((await ok(alex(`payments/${p.id}/retry`, {}))).ms.status, 'sent'); assert.equal(a.m.docs[0].description, 'CASH. two'); assert.equal(a.m.posts, 1);
  a.m.docs[0].deleted = '2027-01-01 10:00:00'; assert.equal((await go({ v: 2, note: 'three' })).s, 502); assert.equal((await alex('payments')).j.payments[0].note, 'two');
});
test('cash becomes USDT, a payment to a counterparty and an expense are changed', async t => {
  const a = await live(t, { ADMIN: '1' }), alex = await a.as('alex'), mus = await a.as('mus'), p = pay({ amount: 17760, orders: [{ id: OLD, amount: 17760 }] }); await ok(alex('payments', p));
  await ok(alex(`payments/${p.id}/edit`, change(p, { method: 'usdt', usdt: 200, rate: 88.8, holder: 'Rupin' }))); assert.equal(a.m.docs[0].description, 'Crypto: dollar rate 88.8, usdt 2'); await ok(alex(`payments/${p.id}/edit`, change(p, { v: 1, method: 'usdt', usdt: 200, rate: 88.8, holder: 'Manpreet' }))); assert.equal(a.m.puts, 1); // the holder is not in MoySklad
  const o = { id: id(), date: '2026-12-20', method: 'cash', amount: 30000, agent: SUP, office: BERLIN, note: '', bills: [{ id: BILL, amount: 30000 }] }; await ok(alex('payouts', o)); assert.deepEqual((await ok(alex(`bills?agent=${SUP}&edit=${o.id}`))).bills.map(x => x.due), [30000, 80000, 1000]);
  const { id: oid, ...b } = o; await ok(alex(`payments/${oid}/edit`, { ...b, v: 0, edit: id(), amount: 40000, bills: [{ id: BILL, amount: 10000 }, { id: BILL2, amount: 30000 }] })); assert.deepEqual(links(a.m.outs[0]), [['invoicein', BILL, 10000], ['invoicein', BILL2, 30000]]);
  const x = { id: id(), method: 'cash', amount: 100, date: '2026-12-20', what: 'taxi' }; await ok(alex('expenses', x)); await ok(alex(`expenses/${x.id}/edit`, { ...x, v: 0, method: 'card', amount: 150 })); const e = (await alex('expenses')).j; assert.deepEqual([e.cash, e.card], [0, 150]);
  const s = (await mus('books')).j.people.filter(y => Object.keys(y.sums).length).map(y => [y.name, y.sums]); assert.deepEqual(s, [['Alex cash', { RUB: -40000 }], ['Alex card', { RUB: -150 }], ['Manpreet', { USDT: 200 }]]);
});
