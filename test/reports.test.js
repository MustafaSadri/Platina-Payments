import test from 'node:test'; import assert from 'node:assert/strict'; import { inflateRawSync } from 'node:zlib';
import { live, pay, id, OLD, NEW, SUP, BILL, BERLIN } from './helpers.js';
import { xlsx } from '../xlsx.js';
// Reads the file back: { sheet name: rows of values }.
function read(b) {
  const files = {}; let at = 0;
  while (b.readUInt32LE(at) === 0x04034b50) { const size = b.readUInt32LE(at + 18), n = b.readUInt16LE(at + 26), from = at + 30 + n; files[b.toString('utf8', at + 30, from)] = inflateRawSync(b.subarray(from, from + size)).toString(); at = from + size; }
  const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  return Object.fromEntries([...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]*)"/g)].map((m, i) => [un(m[1]), [...files[`xl/worksheets/sheet${i + 1}.xml`].matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map(r => [...r[1].matchAll(/<c [^>]*?>(?:<f>[^<]*<\/f>)?<(?:v|is)>(?:<t[^>]*>)?([^<]*)/g)].map(c => /^-?[\d.]+$/.test(c[1]) ? Number(c[1]) : un(c[1])))]));
}
const get = async (who, o) => { const r = await who.raw('report?' + new URLSearchParams(o)); return { s: r.status, type: r.headers.get('content-type'), name: r.headers.get('content-disposition'), b: Buffer.from(await r.arrayBuffer()) }; };

test('Excel report: every ticked part, handovers by person, right totals and period', async t => {
  const a = await live(t), alex = await a.as('alex'), bob = await a.as('bob'), hand = (party_id, amount) => ({ id: id(), party_id, amount }), o = n => [{ id: NEW, amount: n }];
  await alex('payments', pay({ date: '2026-11-15', amount: 5000, orders: [{ id: OLD, amount: 5000 }] })); // before the period
  await alex('payments', pay({ amount: 20000, note: '=1+1 <b>&', orders: [{ id: OLD, amount: 20000 }], handovers: [hand(1, 12050), hand(2, 3000)] }));
  await alex('payments', pay({ method: 'card', amount: 7000, orders: o(7000), handovers: [hand(1, 1000)] })); await alex('payments', pay({ method: 'card3', provider: 'Sunny', account: '89000001122', bank: 'Sber', amount: 1500, orders: o(1500) }));
  await alex('payments', pay({ method: 'usdt', usdt: 200, rate: 88.8, holder: 'Alex wallet', amount: 17760, orders: o(17760) })); await alex('payments', pay({ method: 'adjust', note: 'discount', amount: 900, orders: o(900) }));
  await alex('payouts', { id: id(), date: '2026-12-20', method: 'cash', amount: 3000, agent: SUP, office: BERLIN, note: '', bills: [{ id: BILL, amount: 3000 }] }); await alex('expenses', { id: id(), date: '2026-12-21', method: 'cash', amount: 450, what: 'taxi' });
  const all = { from: '2026-12-01', to: '2026-12-31', parts: 'cash,card,card3,usdt,out,expenses,adjust', people: '1,2' }, r = await get(alex, all); assert.equal(r.s, 200); assert.match(r.name, /platina-report-2026-12-01_2026-12-31\.xlsx/); const x = read(r.b);
  assert.deepEqual(Object.keys(x), ['Summary', 'Received in Alex cash', 'Received on Alex card', 'Received on 3rd-party cards', 'USDT received', 'Paid to counterparties', 'Expenses', 'Adjustments', 'Handed over to Yogesh', 'Handed over to Gurmeet ji']);
  const line = (sheet, first) => x[sheet].find(c => c[0] === first); assert.deepEqual(line('Summary', 'Alex cash'), ['Alex cash', 50, 200, 150.5, 30, 4.5, 0, 65]); assert.deepEqual(line('Summary', 'Alex card'), ['Alex card', 0, 70, 10, 0, 0, 0, 60]); assert.deepEqual(line('Summary', 'Alex wallet, USDT'), ['Alex wallet, USDT', 0, 2, 0, 0, 0, 0, 2]);
  assert.equal((await alex('balances')).j.purses[0].held, 6500); // the same as on the Balances tab
  const c = x['Received in Alex cash'][1]; assert.deepEqual(c.slice(0, 6), [46376, 'ООО Клиент', 200, 150.5, 'Yogesh: 120.5; Gurmeet ji: 30', 49.5]); assert.ok(c.includes('=1+1 <b>&'));
  const y = x['Handed over to Yogesh']; assert.deepEqual(y.slice(1, 3).map(v => [v[1], v[2]]), [[120.5, 'Alex cash'], [10, 'Alex card']]); assert.deepEqual(line('Handed over to Yogesh', 'Total'), ['Total', 130.5]);
  assert.ok(x['Received on 3rd-party cards'][1].includes('Sunny')); assert.ok(x['USDT received'][1].includes('Alex wallet')); assert.ok(x['Paid to counterparties'][1].includes('V-1')); assert.ok(x.Expenses[1].includes('taxi')); assert.ok(x.Adjustments[1].includes('discount'));
  const few = read((await get(alex, { parts: 'expenses', lang: 'ru' })).b); assert.deepEqual(Object.keys(few), ['Итоги', 'Расходы']);
  assert.deepEqual(read((await get(bob, all)).b)['Received in Alex cash'][1], ['Nothing in this period']); // nobody sees another person's money
  for (const [q, code] of [[{ parts: '' }, 'nothing'], [{ parts: 'x' }, 'invalid'], [{ people: '99' }, 'invalid'], [{ parts: 'cash', from: '2026-12-02', to: '2026-12-01' }, 'period'], [{ parts: 'cash', from: '2026-02-30' }, 'date']]) { const e = await get(alex, q); assert.equal(e.s, 400); assert.equal(JSON.parse(e.b).error, code); }
  const st = (await alex('payments')).j; assert.deepEqual([st.received, st.handed, st.open], [51260, 16050, 15950]); assert.deepEqual((await alex('payments?hand=open')).j.payments.map(p => p.amount).sort((m, n) => m - n), [5000, 7000, 20000]); assert.equal((await alex('payments?hand=done')).j.total, 0);
  const p = pay({ amount: 100, orders: o(100), handovers: [hand(1, 100)] }); await alex('payments', p); assert.deepEqual((await alex('payments?hand=done')).j.payments.map(v => v.id), [p.id]);
});
test('sheet names are always valid and different', () => {
  const s = n => ({ name: n, widths: [10], rows: [[{ v: 'x\u0001\ud800' }]] }), long = 'Handed over to Somebody With A Long Name'; const names = Object.keys(read(xlsx([s('a/b[c]:*?'), s(long), s(long + '!'), s("'"), s('SHEET')])));
  assert.equal(names.length, 5); assert.ok(names.every(n => n.length <= 31 && !/[[\]:*?/\\]/.test(n))); assert.equal(new Set(names.map(n => n.toLowerCase())).size, 5);
});
