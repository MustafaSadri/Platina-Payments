import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, id, OLD, SUP, BILL, BERLIN } from './helpers.js';
import { solve, agree, usdtNote } from '../public/account.js';
const coin = (o = {}) => pay({ method: 'usdt', usdt: 500, rate: 88.8, amount: 44400, holder: 'Rupin', orders: [{ id: OLD, amount: 44400 }], ...o });

test('any two of USDT, rate and roubles give the third', () => {
  assert.equal(solve.rub({ usdt: 1300000, rate: 88.8 }), 115440000); assert.equal(solve.usdt({ rub: 115440000, rate: 88.8 }), 1300000); assert.equal(solve.rate({ rub: 115440000, usdt: 1300000 }), 88.8);
  for (let n = 0; n < 5000; n++) { // whichever box is worked out, the server accepts the result
    const usdt = 1 + Math.floor(Math.random() * 1e8), rate = Number((50 + Math.random() * 100).toFixed(4)), rub = 100 + Math.floor(Math.random() * 1e10);
    assert.ok(agree({ usdt, rate, rub: solve.rub({ usdt, rate }) })); assert.ok(agree({ rub, rate, usdt: solve.usdt({ rub, rate }) })); assert.ok(agree({ usdt, rub, rate: solve.rate({ rub, usdt }) }));
  }
  assert.ok(!agree({ usdt: 1300000, rate: 88.8, rub: 115400000 })); assert.equal(usdtNote({ usdt: 1300050, rate: 88.8 }), 'Crypto: dollar rate 88.8, usdt 13 000.50');
});
test('USDT payment: MoySklad gets the roubles, linked to the order', async t => {
  const a = await live(t), alex = await a.as('alex'); assert.equal((await alex('payments', coin())).j.ms.status, 'sent');
  const d = a.m.docs[0]; assert.deepEqual([d.sum, d.description, d.operations[0].linkedSum], [44400, 'Crypto: dollar rate 88.8, usdt 5', 44400]);
  await alex('payments', coin({ note: 'own', holder: 'Alex wallet', usdt: 100, amount: 8880, orders: [{ id: OLD, amount: 8880 }] })); assert.equal(a.m.docs[1].description, 'own');
  const b = (await alex('balances')).j; assert.deepEqual(b.usdt, [{ name: 'Rupin', received: 500, rub: 44400, paid: 0, held: 500 }, { name: 'Alex wallet', received: 100, rub: 8880, paid: 0, held: 100 }]); assert.ok(b.purses.every(x => x.received === 0)); assert.equal((await alex('cards')).j.rate, 88.8);
  assert.equal((await alex(`payments/${(await alex('payments')).j.payments[0].id}/handovers`, { id: id(), party_id: 1, amount: 1, date: '2026-12-21' })).s, 400);
});
test('USDT entries that do not add up are refused', async t => {
  const a = await live(t), alex = await a.as('alex'), bad = async (o, code) => assert.equal((await alex('payments', coin(o))).j.error, code);
  await bad({ usdt: 0 }, 'usdt'); await bad({ rate: 0 }, 'rate'); await bad({ rate: 88.88888 }, 'rate'); await bad({ usdt: 600 }, 'usdt_math'); await bad({ holder: 'Someone' }, 'holder'); await bad({ handovers: [{ id: id(), party_id: 1, amount: 1 }] }, 'invalid'); assert.equal(a.m.posts, 0);
});
test('paying a counterparty from Alex wallet takes the USDT off the wallet', async t => {
  const a = await live(t), alex = await a.as('alex'); await alex('payments', coin({ holder: 'Alex wallet' }));
  const give = o => alex('payouts', { id: id(), date: '2026-12-20', method: 'usdt', usdt: 200, rate: 90, amount: 18000, agent: SUP, office: BERLIN, note: '', bills: [{ id: BILL, amount: 18000 }], ...o });
  assert.equal((await give({ usdt: 0 })).j.error, 'usdt'); assert.equal((await give({ rate: 0 })).j.error, 'rate'); assert.equal((await give({ usdt: 300 })).j.error, 'usdt_math'); assert.equal((await give()).j.ms.status, 'sent');
  const d = a.m.outs[0]; assert.deepEqual([d.sum, d.description, d.operations[0].linkedSum], [18000, 'Crypto: dollar rate 90, usdt 2', 18000]);
  const b = (await alex('balances')).j; assert.deepEqual(b.usdt, [{ name: 'Alex wallet', received: 500, rub: 44400, paid: 200, held: 300 }]); assert.ok(b.purses.every(x => x.held === 0));
});
