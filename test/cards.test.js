import test from 'node:test'; import assert from 'node:assert/strict';
import { live, pay, id, until, OLD } from './helpers.js';
import { readAccount, cardNote } from '../public/account.js';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const lent = (o = {}) => pay({ method: 'card3', provider: 'Satpal', account: '89000001122', bank: 'Alfa', ...o });

test('phone and card numbers', () => {
  for (const s of ['89000001122', '+7 900 000-11-22', '7 (900) 000-11-22', '9000001122', '+7 (900) 000-11-22']) assert.equal(readAccount(s), '+7 (900) 000-11-22');
  assert.equal(readAccount('4111 1111 1111 1111'), 'card *1111'); assert.equal(readAccount('*1111'), 'card *1111'); assert.equal(readAccount('+44 20 7946 0958'), '+442079460958');
  for (const s of ['', '4111 1111 1111 1112', '890556338', '+7 905 563', 'Khan', '12345']) assert.equal(readAccount(s), null);
  assert.equal(cardNote({ account: '+7 (900) 000-11-22', bank: 'Alfa', provider: 'Satpal' }), 'transfer to +7 (900) 000-11-22 alfa (Satpal)');
});

test('third-party card: comment, selected date, proof, not in the balance, nothing to hand over, numbers offered again', async t => {
  const a = await live(t), alex = await a.as('alex'), bob = await a.as('bob'), f = id();
  assert.equal((await alex.put(f, PNG, 'image/png', '../чек 1.exe')).s, 200); assert.equal((await alex.put(f, PNG, 'image/png')).s, 200);
  const p = lent({ files: [f], date: '2026-12-18' }), hand = { id: id(), party_id: 1, amount: 4000 }; assert.equal((await alex('payments', { ...p, handovers: [hand] })).j.error, 'invalid'); assert.equal((await alex('payments', p)).j.ms.status, 'sent');
  const d = a.m.docs[0]; assert.equal(d.description, 'transfer to +7 (900) 000-11-22 alfa (Satpal)'); assert.equal(d.moment.slice(0, 10), '2026-12-18');
  assert.equal(a.m.files.length, 1); assert.equal(a.m.files[0].doc, d.id); assert.equal(a.m.files[0].content, PNG.toString('base64')); assert.match(a.m.files[0].filename, /^[^/\\]*чек 1-[0-9a-f]{6}\.png$/);
  const s = (await alex('payments')).j.payments[0]; assert.equal(s.files[0].status, 'sent'); assert.equal(s.provider, 'Satpal');
  const r = await alex.raw('files/' + f); assert.equal(r.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG); assert.equal((await bob.raw('files/' + f)).status, 404);
  await alex('payments', lent({ provider: 'gurdev', account: '4111111111111111', bank: 'Sber', note: 'my words', amount: 100, orders: [{ id: OLD, amount: 100 }] })); assert.equal(a.m.docs[1].description, 'my words');
  await alex('payments', lent({ provider: 'Gurdev', amount: 100, orders: [{ id: OLD, amount: 100 }] }));
  const c = (await alex('cards')).j; assert.deepEqual(c.providers, ['Satpal', 'Rupin', 'Sunny', 'gurdev']); assert.equal(c.recent.length, 3); assert.ok(!JSON.stringify(c).includes('4111'));
  assert.deepEqual((await alex('balances')).j.purses.map(x => [x.method, x.received, x.held]), [['cash', 0, 0], ['card', 0, 0]]); assert.equal((await alex(`payments/${p.id}/handovers`, { ...hand, date: '2026-12-21' })).j.error, 'invalid');
});

test('third-party card: missing or wrong details are refused', async t => {
  const a = await live(t), alex = await a.as('alex'), bob = await a.as('bob'), bad = async (o, code) => assert.equal((await alex('payments', lent(o))).j.error, code), f = id();
  await bad({ provider: '' }, 'provider'); await bad({ account: '123' }, 'account'); await bad({ bank: '' }, 'bank'); await bad({ files: [id()] }, 'files');
  await bob.put(f, PNG, 'image/png'); await bad({ files: [f] }, 'files');
  assert.equal((await alex.put(id(), Buffer.from('<script>'), 'image/png')).j.error, 'file_type'); assert.equal((await alex.put(id(), PNG, 'text/html')).j.error, 'file_type'); assert.equal((await alex.put(id(), Buffer.alloc(10 * 2 ** 20 + 1), 'image/png')).s, 413);
  assert.equal(a.m.posts, 0);
});

test('a problem with a proof never holds up or repeats the payment', async t => {
  const a = await live(t), alex = await a.as('alex'), one = id(), two = id(); await alex.put(one, PNG, 'image/png'); await alex.put(two, PNG, 'image/png');
  const p = lent({ files: [one] }), q = lent({ files: [two], amount: 100, orders: [{ id: OLD, amount: 100 }] }), file = async x => (await alex('payments')).j.payments.find(y => y.id === x).files[0];
  a.m.files.refuse = true; assert.equal((await alex('payments', p)).j.ms.status, 'sent'); assert.deepEqual([(await file(p.id)).status, (await file(p.id)).error], ['error', 'Файл слишком большой']);
  a.m.files.refuse = false; await alex(`payments/${p.id}/retry`, {}); assert.equal((await file(p.id)).status, 'sent');
  a.m.files.lost = true; await alex('payments', q); await until(async () => (await file(q.id)).status === 'sent'); assert.equal(a.m.files.length, 2); assert.equal(a.m.posts, 2);
});
