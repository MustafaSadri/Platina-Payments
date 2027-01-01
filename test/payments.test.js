import test from 'node:test'; import assert from 'node:assert/strict';
import { live, start, pay, id, AG, AG2, ORG, ORG2, NEW, OLD, VOID, USD, OTHER, INV, BERLIN, EMP, GROUP, STATE, FIELD } from './helpers.js';

test('cash payment: unpaid orders come oldest first and the payment is linked to them in MoySklad', async t => {
  const a = await live(t), alex = await a.as('alex'), l = (await alex('orders?agent=' + AG)).j;
  assert.deepEqual(l.orders.map(o => [o.name, o.due, o.state]), [['SO-1', 70000, 'В работе'], ['SO-2', 100000, 'В работе'], ['SO-3', 7000, 'В работе']]); assert.equal(l.hidden, 1);
  assert.deepEqual(l.orders.map(o => o.invoices), [[], ['INV-2'], []]);
  const p = pay({ amount: 120000, note: 'part', orders: [{ id: OLD, amount: 70000 }, { id: NEW, amount: 50000 }], handovers: [{ id: id(), party_id: 1, amount: 90000 }, { id: id(), party_name: 'Ravi', amount: 20000 }] });
  const r = await alex('payments', p); assert.deepEqual([r.s, r.j.ms.status, r.j.ms.name], [200, 'sent', '0001']);
  const d = a.m.docs[0]; assert.deepEqual([d.syncId, d.sum, d.applicable, d.moment], [p.id, 120000, true, '2026-12-20 12:00:00']); assert.equal(d.description, 'CASH. part');
  assert.ok(d.organization.meta.href.endsWith(ORG)); assert.ok(d.agent.meta.href.endsWith(AG));
  assert.deepEqual(d.operations.map(o => [o.meta.type, o.meta.href.split('/').pop(), o.linkedSum]), [['customerorder', OLD, 70000], ['invoiceout', INV, 50000]]);
  assert.ok(d.state.meta.href.endsWith(STATE)); assert.ok(d.owner.meta.href.endsWith(EMP)); assert.ok(d.group.meta.href.endsWith(GROUP)); assert.equal(d.attributes.length, 1); assert.ok(d.attributes[0].meta.href.endsWith(FIELD)); assert.ok(d.attributes[0].value.meta.href.endsWith(BERLIN));
  assert.deepEqual((await alex('payments')).j.payments[0].links.map(x => [x.type, x.name]), [['customerorder', 'SO-1'], ['invoiceout', 'INV-2']]);
  assert.deepEqual((await alex('orders?agent=' + AG)).j.orders.map(o => [o.name, o.due]), [['SO-2', 50000], ['SO-3', 7000]]);
  const b = (await alex('balances')).j; assert.deepEqual([b.purses[0].received, b.purses[0].handed, b.purses[0].held, b.people.map(x => x.name)], [120000, 110000, 10000, ['Yogesh', 'Ravi']]);
  assert.equal((await alex('payments', p)).j.ms.name, '0001'); assert.equal(a.m.posts, 1); // the same save again changes nothing
  assert.equal((await alex('payments', { ...p, amount: 1 })).j.error, 'already_saved');
  assert.equal((await alex(`payments/${p.id}/handovers`, { id: id(), party_id: 2, amount: 10001, date: '2026-12-21' })).j.error, 'over_payment');
  assert.equal((await alex(`payments/${p.id}/handovers`, { id: id(), party_id: 2, amount: 10000, date: '2026-12-21' })).s, 200); assert.equal((await alex('balances')).j.purses[0].held, 0);
});

test('wrong entries are refused and nothing is sent', async t => {
  const a = await live(t), alex = await a.as('alex'), bad = async (o, code) => assert.equal((await alex('payments', pay(o))).j.error, code);
  await bad({ amount: 0 }, 'amount'); await bad({ amount: 10.5 }, 'amount'); await bad({ date: '2026-02-30' }, 'date'); await bad({ date: '2099-01-01' }, 'future'); await bad({ method: 'cheque' }, 'method'); await bad({ agent: id() }, 'agent'); await bad({ office: '' }, 'office'); await bad({ office: id() }, 'office');
  await bad({ orders: [] }, 'unlinked'); await bad({ orders: [{ id: OLD, amount: 9999 }] }, 'unlinked');
  await bad({ amount: 70001, orders: [{ id: OLD, amount: 70001 }] }, 'order_paid'); await bad({ amount: 1000, orders: [{ id: OLD, amount: 1001 }] }, 'over_orders'); await bad({ orders: [{ id: USD, amount: 10 }] }, 'order'); await bad({ orders: [{ id: id(), amount: 10 }] }, 'order');
  await bad({ agent: AG2, orders: [{ id: OLD, amount: 10 }] }, 'order'); await bad({ orders: [{ id: OLD, amount: 10 }, { id: OTHER, amount: 10 }] }, 'mixed_org');
  await bad({ handovers: [{ id: id(), party_id: 1, amount: 10001 }] }, 'over_payment'); await bad({ handovers: [{ id: id(), party_id: 99, amount: 1 }] }, 'party');
  assert.equal(a.m.posts, 0); assert.equal((await alex('payments')).j.total, 0);
});

test('people see only their own payments, and need to sign in', async t => {
  const a = await live(t), alex = await a.as('alex'), bob = await a.as('bob'), p = pay(); await alex('payments', p);
  assert.equal((await a.as('alex', 'nope')).status, 401); assert.equal((await (await a.as('alex', 'nope'))('payments')).s, 401);
  assert.equal((await bob('payments')).j.total, 0); assert.equal((await bob('balances')).j.purses[0].received, 0); assert.equal((await bob(`payments/${p.id}/handovers`, { id: id(), party_id: 1, amount: 1, date: '2026-12-21' })).s, 404); assert.equal((await bob('payments', p)).s, 409);
  const x = await fetch(a.base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' }); assert.equal(x.status, 403);
  assert.equal((await fetch(a.base + '/.env')).status, 404);
  assert.equal((await alex('payments?q=' + encodeURIComponent('клиент'))).j.total, 1); assert.equal((await alex('payments?month=2026-11')).j.total, 0);
});

test('the company is taken from the order', async t => {
  const a = await live(t), alex = await a.as('alex'); await alex('payments', pay({ amount: 100, orders: [{ id: OTHER, amount: 100 }] })); assert.ok(a.m.docs[0].organization.meta.href.endsWith(ORG2));
});

test('money beyond what the invoice has left is linked to the order itself', async t => {
  const a = await live(t), alex = await a.as('alex'), links = d => d.operations.map(o => [o.meta.type, o.linkedSum]);
  await alex('payments', pay({ amount: 80000, orders: [{ id: NEW, amount: 80000 }] })); assert.deepEqual(links(a.m.docs[0]), [['invoiceout', 60000], ['customerorder', 20000]]);
  await alex('payments', pay({ amount: 20000, orders: [{ id: NEW, amount: 20000 }] })); assert.deepEqual(links(a.m.docs[1]), [['customerorder', 20000]]); assert.ok(!(await alex('orders?agent=' + AG)).j.orders.some(o => o.id === NEW));
});

test('a payment that looks like one already entered is reported', async t => {
  const a = await live(t), alex = await a.as('alex'), q = (n, d) => alex(`similar?agent=${AG}&amount=${n}&date=${d}`); assert.deepEqual((await q(10000, '2026-12-20')).j, []);
  await alex('payments', pay()); assert.deepEqual((await q(10000, '2026-12-21')).j, [{ name: '0001', date: '2026-12-20' }]); assert.deepEqual((await q(9999, '2026-12-20')).j, []);
});

test('Alex card: its note becomes the comment, and its money is counted apart from cash', async t => {
  const a = await live(t), alex = await a.as('alex');   await alex('payments', pay()); await alex('payments', pay({ method: 'card', amount: 500, note: 'transfer to alex card, sber', orders: [{ id: OLD, amount: 500 }], handovers: [{ id: id(), party_id: 1, amount: 200 }] })); await alex('payments', pay({ method: 'card', amount: 100, orders: [{ id: OLD, amount: 100 }] }));
  assert.deepEqual(a.m.docs.map(d => d.description), ['CASH', 'transfer to alex card, sber', 'transfer to alex card']); assert.ok(a.m.docs[1].owner.meta.href.endsWith(EMP)); assert.equal(a.m.docs[1].operations.length, 1);
  assert.deepEqual((await alex('balances')).j.purses, [{ method: 'cash', received: 10000, handed: 0, paid: 0, spent: 0, fixed: 0, held: 10000 }, { method: 'card', received: 600, handed: 200, paid: 0, spent: 0, fixed: 0, held: 400 }]);
});

test('practice mode sends nothing', async t => {
  const a = await start(t), alex = await a.as('alex'); assert.equal((await alex('me')).j.practice, true);
  const ag = (await alex('agents?q=')).j.agents[0], o = (await alex('orders?agent=' + ag.id)).j.orders; assert.equal(o.length, 3);
  assert.equal((await alex('payments', pay({ amount: 150000, office: 'berlin', agent: ag.id, orders: [{ id: o[0].id, amount: 150000 }] }))).j.ms.status, 'practice'); assert.equal((await alex('orders?agent=' + ag.id)).j.orders[0].due, o[0].due - 150000);
});
