import test from 'node:test'; import assert from 'node:assert/strict'; import { inflateRawSync } from 'node:zlib';
import { live, pay, until, connect, id, OLD, NEW, AG, AG2, BERLIN, EMP, VIRT } from './helpers.js'; import { passedOn, toUsd, FIXED } from '../public/account.js';
const D = '2027-01-01', both = async t => { const a = await live(t, { ADMIN: '1' }); return { a, alex: await a.as('alex'), mus: await a.as('mus') }; };
const people = async mus => Object.fromEntries((await mus('books')).j.people.map(p => [p.name, p])), sums = async mus => Object.fromEntries(Object.values(await people(mus)).filter(p => Object.keys(p.sums).length).map(p => [p.name, p.sums]));
const ok = async r => { const x = await r; assert.equal(x.s, 200, JSON.stringify(x.j)); return x.j; }, bad = async (r, code) => assert.equal((await r).j.error, code);
const move = (kind, o) => ({ id: id(), kind, date: D, note: '', ...o });

test('the fixed rates give the numbers of the old app', () => {
  const r = FIXED; assert.equal(passedOn({ cur: 'USD', pay: 'USDT', amount: 100000, r }), 100819); assert.equal(toUsd(50000, r), 49594); assert.equal(passedOn({ cur: 'USDT', pay: 'USD', amount: 50000, r }), 49594);
  assert.equal(passedOn({ cur: 'USD', pay: 'INR', amount: 100000, costs: 1000, rate: 90 }), 8910000); assert.equal(passedOn({ cur: 'INR', pay: 'USD', amount: 8910000, rate: 90 }), 99000);
});
test('the whole way: Alex, Yogesh, Prince, Spirit Age, goods received', async t => {
  const { alex, mus } = await both(t); await ok(alex('payments', pay({ amount: 50000, orders: [{ id: NEW, amount: 50000 }], handovers: [{ id: id(), party_id: 1, amount: 40000 }] })));
  assert.deepEqual(await sums(mus), { 'Alex cash': { RUB: 10000 }, Yogesh: { RUB: 40000 } }); const p = await people(mus), y = { party_id: p.Yogesh.id }, prince = { party_id: p.Prince.id }, spirit = { party_id: p['Spirit Age'].id };
  const c = move('convert', { from: y, amount: 30000, costs: 1000, got_cur: 'USDT', rate: 80, got: 363, to: prince, rate_usdt: 3.664, rate_usd: 3.694 }); // (300 - 10) / 80 = 3.63 USDT, kept by Prince as 3.60 USD
  await ok(mus('moves', c)); await ok(mus('moves', c)); await bad(mus('moves', { ...c, amount: 20000, got: 238 }), 'already_saved'); assert.deepEqual(await sums(mus), { 'Alex cash': { RUB: 10000 }, Yogesh: { RUB: 10000 }, Prince: { USD: 360 } });
  await ok(mus('moves', move('expense', { from: y, cur: 'RUB', amount: 2000, what: 'courier' })));
  await ok(mus('moves', move('settle', { from: prince, cur: 'USD', pay: 'USD', amount: 100000, given: 100000, to: spirit, keeps: true }))); // more than he has: now we owe him
  await ok(mus('moves', move('settle', { from: prince, cur: 'USD', pay: 'USDT', amount: 100000, given: 100819, rate_usdt: 3.664, rate_usd: 3.694, to: { party_name: 'Ravi' }, keeps: false }))); // paid out, in nobody's balance
  await ok(mus('moves', move('goods', { from: spirit, cur: 'USD', amount: 60000, what: 'Invoice 17, 40 boxes' })));
  assert.deepEqual(await sums(mus), { 'Alex cash': { RUB: 10000 }, Yogesh: { RUB: 8000 }, Prince: { USD: 360 - 200000 }, 'Spirit Age': { USD: 40000 } });
  const s = await ok(mus('statement?party=' + p.Yogesh.id)), b = s.books[0]; assert.deepEqual([b.cur, b.opening, b.in, b.out, b.closing], ['RUB', 0, 40000, 32000, 8000]); assert.deepEqual(b.rows.map(r => [r.type, r.sub, r.side, r.amount, r.balance]), [['hand', 'cash', 'in', 40000, 40000], ['move', 'convert', 'out', 30000, 10000], ['move', 'expense', 'out', 2000, 8000]]);
  const late = await ok(mus(`statement?party=${p.Yogesh.id}&from=${D}`)); assert.equal(late.books[0].opening, 40000); assert.equal(late.books[0].rows.length, 2);
  const x = await mus.raw('statement.xlsx?party=' + p.Yogesh.id), bytes = Buffer.from(await x.arrayBuffer()); assert.equal(x.status, 200); assert.match(x.headers.get('content-disposition'), /statement-yogesh\.xlsx/); const text = unzip(bytes); assert.match(text, /Yogesh RUB/); assert.match(text, /courier/); assert.match(text, /Converted/);
  const all = unzip(Buffer.from(await (await mus.raw('statement.xlsx')).arrayBuffer())); for (const w of ['Spirit Age USD', 'Prince USD', 'Alex cash RUB', 'Invoice 17, 40 boxes', 'Ravi']) assert.ok(all.includes(w), w);
});
function unzip(b) { let out = ''; for (let i = 0; b.readUInt32LE(i) === 0x04034b50;) { const n = b.readUInt32LE(i + 18), s = i + 30 + b.readUInt16LE(i + 26); out += inflateRawSync(b.subarray(s, s + n)).toString(); i = s + n; } return out; }
test('wrong moves are refused', async t => {
  const { mus } = await both(t), p = await people(mus), y = { party_id: p.Yogesh.id }, prince = { party_id: p.Prince.id }, c = o => mus('moves', move('convert', { from: y, amount: 30000, got_cur: 'USDT', rate: 80, got: 375, to: { party_id: p.Rupin.id }, ...o }));
  await bad(c({ got: 3750 }), 'math'); await bad(c({ rate: 0 }), 'rate'); await bad(c({ costs: 30000 }), 'costs'); await bad(c({ to: {} }), 'party'); await bad(c({ got_cur: 'INR' }), 'cur'); await bad(c({ to: prince }), 'pair'); await bad(c({ to: { party_id: p['Alex cash'].id } }), 'purse_cur'); await bad(c({ date: '2099-01-01' }), 'future');
  const s = o => mus('moves', move('settle', { from: prince, cur: 'USD', pay: 'USD', amount: 100, given: 100, to: y, keeps: true, ...o }));
  await bad(s({ given: 99 }), 'math'); await bad(s({ to: prince }), 'same_person'); await bad(s({ pay: 'USDT', given: 101 }), 'pair'); await bad(s({ from: y, cur: 'USDT', pay: 'USDT', to: prince }), 'prince_usd'); await bad(s({ cur: 'RUB' }), 'cur');
  await bad(mus('moves', move('goods', { from: prince, cur: 'USD', amount: 100, what: '' })), 'goods'); await bad(mus('moves', move('adjust', { to: y, cur: 'RUB', dir: 'add', amount: 5, note: ' ' })), 'reason'); await bad(mus('moves', move('adjust', { to: { party_id: p['Alex wallet'].id }, cur: 'RUB', dir: 'add', amount: 5, note: 'why' })), 'purse_cur');
  assert.deepEqual(await sums(mus), {});
});
test('Alex never reaches what belongs to Mustafa', async t => {
  const { a, alex, mus } = await both(t); for (const x of ['books', 'statement', 'outside', 'history?ref=x', 'statement.xlsx']) assert.equal((await alex.raw(x)).status, 404, x); assert.equal((await alex('moves', move('adjust', {}))).s, 404);
  assert.deepEqual((await alex('parties')).j.map(p => p.name), ['Yogesh', 'Gurmeet ji']); assert.equal((await mus('payments', pay())).s, 404); assert.equal(a.m.posts, 0);
  await bad(alex('payments', pay({ handovers: [{ id: id(), party_name: 'alex CASH', amount: 5 }] })), 'party');
});
test('corrections need a reason and show in Alex\'s balance and report', async t => {
  const { alex, mus } = await both(t), p = await people(mus); await ok(alex('payments', pay())); const m = move('adjust', { to: { party_id: p['Alex cash'].id }, cur: 'RUB', dir: 'less', amount: 2500, note: 'counted wrong' }); await ok(mus('moves', m));
  await ok(mus('moves', move('adjust', { to: { party_id: p['Alex wallet'].id }, cur: 'USDT', dir: 'add', amount: 700, note: 'opening balance' })));
  const b = (await alex('balances')).j; assert.deepEqual([b.purses[0].held, b.purses[0].fixed], [7500, -2500]); assert.equal(b.usdt.find(x => x.name === 'Alex wallet').held, 700); assert.deepEqual(b.moves.map(x => x.note).sort(), ['counted wrong', 'opening balance']);
  assert.match(unzip(Buffer.from(await (await alex.raw('report?parts=cash')).arrayBuffer())), /Corrections/);
  await ok(mus(`moves/${m.id}/edit`, { ...m, amount: 3000, v: 0 })); await bad(mus(`moves/${m.id}/edit`, { ...m, amount: 1, v: 0 }), 'changed'); await bad(mus(`moves/${m.id}/edit`, { ...m, amount: 3000, v: 1 }), 'nochange'); assert.equal((await alex('balances')).j.purses[0].held, 7000);
  const h = (await mus('history?ref=' + m.id)).j; assert.deepEqual(h.map(x => [x.by, x.action]), [['Mustafa', 'adjust'], ['Mustafa', 'edit']]); assert.deepEqual(h[1].detail, { amount: [2500, 3000] });
  await ok(mus(`moves/${m.id}/remove`, {})); assert.equal((await alex('balances')).j.purses[0].held, 10000); assert.equal((await mus('statement')).j.total, 2); assert.equal((await mus('statement?off=1')).j.total, 3);
});
test('payments made by others in MoySklad: found, given to a person, settled once', async t => {
  const { a, alex, mus } = await both(t), meta = (x, i) => ({ meta: { href: 'http://x/entity/' + x + '/' + i } }), doc = (name, sum, o) => ({ id: id(), name, moment: '2027-01-01 10:00:00.000', sum, agent: meta('counterparty', AG2), owner: meta('employee', EMP), ownerName: 'Klim B.', applicable: true, operations: [], ...o });
  await ok(alex('payments', pay({ date: D }))); const k = doc('00600', 9000), l = doc('00601', 500); a.m.docs.push(k, l, doc('v', 1, { attributes: [{ id: VIRT, name: 'Virtual Adjustment Payment', value: true }] }), doc('u', 1, { applicable: false }));
  const find = async () => (await mus('outside?from=' + D)).j.map(x => [x.name, x.left, x.owner, x.agent]); assert.deepEqual(await find(), [['00600', 9000, 'Klim B.', 'Other'], ['00601', 500, 'Klim B.', 'Other']]);
  const b = { kind: 'outside', to: { party_id: 2 }, items: [{ id: id(), ms_id: k.id, amount: 6000 }] }; await ok(mus('outside', b)); await ok(mus('outside', b)); assert.deepEqual((await find())[0].slice(0, 2), ['00600', 3000]); await bad(mus('outside', { ...b, items: [{ id: id(), ms_id: k.id, amount: 3001 }] }), 'over_payment');
  await bad(mus('outside', { ...b, items: [{ id: id(), ms_id: a.m.docs[0].id, amount: 1 }] }), 'ours'); await bad(mus('outside', { kind: 'skip', note: '', items: [{ id: id(), ms_id: l.id, amount: 500 }] }), 'reason'); await ok(mus('outside', { kind: 'skip', note: 'paid to the bank', items: [{ id: id(), ms_id: l.id, amount: 500 }] }));
  assert.equal((await find()).length, 1); assert.deepEqual((await sums(mus))['Gurmeet ji'], { RUB: 6000 }); assert.equal(a.m.posts, 1); assert.equal(a.m.puts, undefined); // nothing is written there
});
test('two people change the same entry: the second is told, nothing is overwritten', async t => {
  const { alex, mus } = await both(t), h = { id: id(), party_id: 1, amount: 400 }; await ok(alex('payments', pay({ handovers: [h] }))); const e = o => ({ party_id: 2, amount: 500, date: D, note: 'x', v: 0, ...o });
  await ok(alex(`handovers/${h.id}/edit`, e())); await bad(mus(`handovers/${h.id}/edit`, e({ amount: 1 })), 'changed'); await bad(mus(`handovers/${h.id}/edit`, e({ v: 1, amount: 10001 })), 'over_payment'); assert.deepEqual((await sums(mus))['Gurmeet ji'], { RUB: 500 });
  assert.deepEqual((await mus('history?ref=' + h.id)).j[1].detail, { party_id: ['Yogesh', 'Gurmeet ji'], amount: [400, 500], date: ['2026-12-20', D], note: ['', 'x'] }); await ok(mus(`handovers/${h.id}/remove`, {})); assert.deepEqual(await sums(mus), { 'Alex cash': { RUB: 10000 } });
});
