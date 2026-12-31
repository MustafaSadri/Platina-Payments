import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, id, OLD } from './helpers.js';
const exp = (o = {}) => ({ id: id(), date: '2026-12-20', method: 'cash', amount: 3000, what: 'Taxi', ...o });

test('expenses come off cash or card and never reach MoySklad', async t => {
  const a = await live(t), alex = await a.as('alex'), bob = await a.as('bob'); await alex('payments', pay()); const posts = a.m.posts, gets = a.m.gets.length, e = exp();
  assert.equal((await alex('expenses', e)).s, 200); assert.equal((await alex('expenses', e)).s, 200); // the same save again changes nothing
  assert.equal((await alex('expenses', { ...e, amount: 1 })).j.error, 'already_saved'); await alex('expenses', exp({ method: 'card', amount: 500, what: 'Water', date: '2026-11-30' }));
  const held = async () => (await alex('balances')).j.purses.map(x => [x.spent, x.held]); assert.deepEqual(await held(), [[3000, 7000], [500, -500]]);
  const l = (await alex('expenses')).j; assert.deepEqual([l.total, l.cash, l.card, l.expenses.map(x => x.what)], [2, 3000, 500, ['Taxi', 'Water']]); assert.equal((await alex('expenses?month=2026-11')).j.total, 1);
  assert.equal((await bob('expenses')).j.total, 0); assert.equal((await bob(`expenses/${e.id}/remove`, {})).s, 404); assert.equal((await bob('expenses', e)).s, 409);
  assert.equal((await alex(`expenses/${e.id}/remove`, {})).s, 200); assert.equal((await alex(`expenses/${e.id}/remove`, {})).s, 404); assert.deepEqual(await held(), [[0, 10000], [500, -500]]);
  assert.equal(a.m.posts, posts); assert.equal(a.m.gets.length, gets); assert.equal((await alex('payments')).j.total, 1);
});
test('wrong expenses are refused', async t => {
  const a = await live(t), alex = await a.as('alex'), bad = async (o, code) => assert.equal((await alex('expenses', exp(o))).j.error, code);
  await bad({ amount: 0 }, 'amount'); await bad({ amount: 1.5 }, 'amount'); await bad({ what: ' ' }, 'what'); await bad({ method: 'usdt' }, 'source'); await bad({ date: '2099-01-01' }, 'future'); await bad({ date: '' }, 'date'); assert.equal((await alex('expenses')).j.total, 0);
});
