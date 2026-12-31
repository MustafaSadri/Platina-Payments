import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, until, OLD } from './helpers.js';
const wait = n => new Promise(ok => setTimeout(ok, n)), small = o => pay({ amount: 1000, orders: [{ id: OLD, amount: 1000 }], ...o });

test('deleted, erased or un-posted in MoySklad: Alex is warned, balances stay, restoring clears it', async t => {
  const a = await live(t, { CHECK_SECONDS: '0.2' }), alex = await a.as('alex'), bob = await a.as('bob'), l = [small(), small(), small(), small()];
  for (const p of l) await alex('payments', p);
  const [bin, erased, unposted, slow] = a.m.docs, state = async () => Object.fromEntries((await alex('payments')).j.payments.map(p => [p.id, [p.ms.gone, p.ms.goneAt]])), count = async () => (await alex('gone')).j.count;
  await wait(500); assert.deepEqual((await alex('gone')).j, { count: 0, amount: 0, counted: 0 });
  bin.deleted = '2026-12-30 13:16:51.192'; bin.applicable = false; unposted.applicable = false; slow.unlisted = true; a.m.docs = a.m.docs.filter(d => d !== erased);
  await until(async () => await count() === 3); const s = await state();
  assert.deepEqual(s[l[0].id], ['deleted', '2026-12-30']); assert.equal(s[l[1].id][0], 'deleted'); assert.equal(s[l[2].id][0], 'unposted');
  assert.equal(s[l[3].id][0], null); // missing from the list, but there when opened: no false alarm
  assert.equal((await alex('gone')).j.amount, 3000); assert.equal((await alex('payments?gone=1')).j.total, 3); assert.equal((await alex('balances')).j.purses[0].received, 4000);
  assert.equal((await bob('gone')).j.count, 0);
  delete bin.deleted; bin.applicable = true; unposted.applicable = true; await until(async () => await count() === 1); assert.equal((await state())[l[0].id][0], null);
});
test('MoySklad not answering is never taken for a deleted payment', async t => {
  const a = await live(t, { CHECK_SECONDS: '0.2' }), alex = await a.as('alex'); await alex('payments', small()); a.m.mode = 'down'; await wait(1000); assert.equal((await alex('gone')).j.count, 0);
});
