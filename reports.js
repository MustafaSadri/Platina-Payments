// The Excel report: a summary, then one sheet for everything that was ticked.
import { xlsx } from './xlsx.js';

export const PARTS = ['cash', 'card', 'card3', 'usdt', 'out', 'expenses', 'adjust'];
const L = {
  en: { report: 'Platina payments: report', person: 'Prepared for', period: 'Period', all: 'all dates', till: 'up to {0}', since: 'from {0}', practice: 'PRACTICE DATA, NOT REAL', summary: 'Summary', accounts: "Alex's money", account: 'Account', before: 'Before the period', received: 'Received', handed: 'Handed over', paid: 'Paid to counterparties', spent: 'Expenses', fixed: 'Corrections', end: 'At the end', sheets: 'In this file', sheet: 'Sheet', records: 'Records', total: 'Total, ₽',
    cash: 'Alex cash', card: 'Alex card', wallet: 'Alex wallet, USDT', s_cash: 'Received in Alex cash', s_card: 'Received on Alex card', s_card3: 'Received on 3rd-party cards', s_usdt: 'USDT received', s_out: 'Paid to counterparties', s_expenses: 'Expenses', s_adjust: 'Adjustments', s_hand: 'Handed over to {0}',
    date: 'Date', customer: 'Customer', amount: 'Amount, ₽', to: 'Handed over to', left: 'Not handed over, ₽', handedsum: 'Handed over, ₽', orders: 'Orders', invoices: 'Supplier invoices', office: 'Office', note: 'Note', number: 'MoySklad №', state: 'Status', owner: 'Whose card', phone: 'Phone or card', bank: 'Bank', usdt: 'USDT', rate: 'Rate', holder: 'Who has the USDT', who: 'Counterparty', from: 'Paid from', what: 'What it was for', reason: 'Reason', paydate: 'Payment date', source: 'From', totalrow: 'Total', empty: 'Nothing in this period',
    sent: 'in MoySklad', queued: 'waiting to be sent', error: 'refused by MoySklad', deleted: 'deleted in MoySklad', unposted: 'un-posted in MoySklad', m_practice: 'practice' },
  ru: { report: 'Платежи Platina: отчёт', person: 'Для кого', period: 'Период', all: 'все даты', till: 'по {0}', since: 'с {0}', practice: 'УЧЕБНЫЕ ДАННЫЕ, НЕ НАСТОЯЩИЕ', summary: 'Итоги', accounts: 'Деньги Алекса', account: 'Счёт', before: 'До периода', received: 'Получено', handed: 'Передано', paid: 'Заплачено контрагентам', spent: 'Расходы', fixed: 'Исправления', end: 'На конец', sheets: 'В этом файле', sheet: 'Лист', records: 'Записей', total: 'Всего, ₽',
    cash: 'Наличные Алекса', card: 'Карта Алекса', wallet: 'Alex wallet, USDT', s_cash: 'Получено наличными', s_card: 'Получено на карту Алекса', s_card3: 'Получено на чужие карты', s_usdt: 'Получено USDT', s_out: 'Оплата контрагентам', s_expenses: 'Расходы', s_adjust: 'Корректировки', s_hand: 'Передано: {0}',
    date: 'Дата', customer: 'Клиент', amount: 'Сумма, ₽', to: 'Кому передано', left: 'Не передано, ₽', handedsum: 'Передано, ₽', orders: 'Заказы', invoices: 'Счета поставщика', office: 'Офис', note: 'Комментарий', number: '№ в МойСклад', state: 'Статус', owner: 'Чья карта', phone: 'Телефон или карта', bank: 'Банк', usdt: 'USDT', rate: 'Курс', holder: 'У кого USDT', who: 'Контрагент', from: 'Откуда заплачено', what: 'На что', reason: 'Причина', paydate: 'Дата платежа', source: 'Откуда', totalrow: 'Итого', empty: 'За этот период ничего нет',
    sent: 'в МойСклад', queued: 'ждёт отправки', error: 'отклонён МойСклад', deleted: 'удалён в МойСклад', unposted: 'не проведён в МойСклад', m_practice: 'учебный' },
};
const dmy = d => d.split('-').reverse().join('.');

// q runs a query and returns its rows; every query is limited to one person's entries.
export async function report({ q, user, practice, from, to, parts, people, lang, wallet }) {
  const w = L[lang] || L.en, t = (k, a) => w[k].replace('{0}', a), lo = from || '0000', hi = to || '9999', mine = [practice, user.id];
  // Each payment comes with the names of its orders and with who got its money.
  const pays = async where => {
    const l = await q(`SELECT * FROM payments WHERE practice=? AND user_id=? AND cancelled_at IS NULL AND date BETWEEN ? AND ? AND ${where} ORDER BY date, created_at`, ...mine, lo, hi), ids = l.map(p => p.id), by = new Map(l.map(p => [p.id, Object.assign(p, { orders: [], given: [] })]));
    for (const o of await q('SELECT payment_id,name FROM payment_orders WHERE payment_id=ANY(?) AND dropped=0 ORDER BY n', ids)) by.get(o.payment_id).orders.push(o.name);
    for (const { payment_id, ...x } of await q('SELECT h.payment_id, x.name, SUM(h.amount) amount FROM handovers h JOIN parties x ON x.id=h.party_id WHERE h.payment_id=ANY(?) AND h.cancelled_at IS NULL GROUP BY h.payment_id, x.id ORDER BY MIN(h.created_at)', ids)) by.get(payment_id).given.push(x);
    return l;
  }, orders = p => p.orders.join(', ');
  const status = p => w[p.ms_gone || (p.ms_status === 'practice' ? 'm_practice' : p.ms_status)] || p.ms_status, src = p => p.method === 'usdt' ? wallet : w[p.method];
  // One column: heading, look, width, value; money is in hundredths and gets a total.
  const date = ['date', 'date', 12, p => p.date], sum = ['amount', 'money', 15, p => p.amount], customer = ['customer', 'text', 30, p => p.agent_name], docs = [['orders', 'text', 22, orders], ['office', 'text', 16, p => p.office_name], ['note', 'text', 36, p => p.note], ['number', 'text', 13, p => p.ms_name], ['state', 'text', 22, status]];
  const hand = [['handedsum', 'money', 16, p => p.given.reduce((n, x) => n + x.amount, 0)], ['to', 'text', 28, p => p.given.map(x => p.given.length > 1 ? `${x.name}: ${x.amount / 100}` : x.name).join('; ')], ['left', 'money', 18, p => p.amount - p.given.reduce((n, x) => n + x.amount, 0)]];
  const coin = [['usdt', 'money', 13, p => p.usdt], ['rate', 'rate', 10, p => p.rate]];
  const own = async m => [await pays(`out=0 AND method='${m}'`), [date, customer, sum, ...hand, ...docs]];
  const make = {
    cash: () => own('cash'), card: () => own('card'),
    card3: async () => [await pays("out=0 AND method='card3'"), [date, customer, sum, ['owner', 'text', 16, p => p.provider], ['phone', 'text', 22, p => p.account], ['bank', 'text', 14, p => p.bank], ...docs]],
    usdt: async () => [await pays("out=0 AND method='usdt'"), [date, customer, ...coin, sum, ['holder', 'text', 20, p => p.holder], ...docs]],
    out: async () => [await pays('out=1'), [date, ['who', 'text', 30, p => p.agent_name], sum, ['from', 'text', 16, src], ...coin, ['invoices', 'text', 22, orders], ...docs.slice(1)]],
    expenses: async () => [await q('SELECT * FROM expenses WHERE practice=? AND user_id=? AND cancelled_at IS NULL AND date BETWEEN ? AND ? ORDER BY date, created_at', ...mine, lo, hi), [date, ['what', 'text', 44, p => p.what], sum, ['from', 'text', 16, src]]],
    adjust: async () => [await pays("method='adjust'"), [date, customer, sum, ['reason', 'text', 44, p => p.note], docs[0], docs[1], ...docs.slice(3)]],
  };
  const handed = async id => [await q(`SELECT h.date, h.amount, h.note, p.agent_name, p.method, p.date paydate, p.ms_name FROM handovers h JOIN payments p ON p.id=h.payment_id
    WHERE p.practice=? AND p.user_id=? AND p.cancelled_at IS NULL AND h.cancelled_at IS NULL AND h.date BETWEEN ? AND ? AND h.party_id=? ORDER BY h.date, h.created_at`, ...mine, lo, hi, id), [date, sum, ['source', 'text', 18, src], customer, ['paydate', 'date', 14, p => p.paydate], ['note', 'text', 36, p => p.note], docs[3]]];
  function table(name, [rows, cols]) {
    const cells = rows.map(p => cols.map(([, s, , get]) => { const v = get(p); return v == null ? null : { s, v: s === 'money' ? v / 100 : v }; })), last = rows.length + 1;
    // The total follows the filter buttons: it adds up only the rows that are shown.
    const total = cols.map(([, s, , get], i) => i === 0 ? { v: w.totalrow, s: 'bold' } : s === 'money' && rows.length ? { v: rows.reduce((n, p) => n + (get(p) || 0), 0) / 100, s: 'total', f: `SUBTOTAL(109,${String.fromCharCode(65 + i)}2:${String.fromCharCode(65 + i)}${last})` } : null);
    return { name, count: rows.length, sum: rows.reduce((n, p) => n + p.amount, 0), widths: cols.map(c => c[2]), table: [0, rows.length], rows: [cols.map(([k, s]) => ({ v: w[k], s: s === 'money' || s === 'rate' ? 'headnum' : 'head' })), ...cells, ...(rows.length ? [[], total] : [[{ v: w.empty }]])] };
  }
  const sheets = []; for (const k of PARTS.filter(k => parts.includes(k))) sheets.push(table(w['s_' + k], await make[k]())); for (const x of people) sheets.push(table(t('s_hand', x.name), await handed(x.id)));

  // Alex's own accounts: what was there before the period, what came and went, and what was left.
  const one = async (sql, ...a) => (await q(sql, ...a))[0].s || 0, between = async (m, a, b) => {
    const pay = (out, c) => one(`SELECT SUM(${c}) s FROM payments WHERE practice=? AND user_id=? AND cancelled_at IS NULL AND method=? AND out=? AND date>=? AND date<? ${m === 'usdt' ? 'AND holder=?' : ''}`, ...mine, m, out, a, b, ...(m === 'usdt' ? [wallet] : [])), c = m === 'usdt' ? 'usdt' : 'amount';
    return Promise.all([pay(0, c), m === 'usdt' ? 0 : one('SELECT SUM(h.amount) s FROM handovers h JOIN payments p ON p.id=h.payment_id WHERE p.practice=? AND p.user_id=? AND p.cancelled_at IS NULL AND h.cancelled_at IS NULL AND p.method=? AND h.date>=? AND h.date<?', ...mine, m, a, b), pay(1, c), m === 'usdt' ? 0 : one('SELECT SUM(amount) s FROM expenses WHERE practice=? AND user_id=? AND cancelled_at IS NULL AND method=? AND date>=? AND date<?', ...mine, m, a, b),
      // what Mustafa corrected on this account, or moved out of the wallet; turned round, because everything after the first number is taken off
      one('SELECT SUM(CASE WHEN m.to_id=x.id THEN -m.to_amount ELSE m.amount END) s FROM moves m JOIN parties x ON x.purse=? AND (x.id=m.from_id OR (x.id=m.to_id AND m.keeps=1)) WHERE m.practice=? AND m.cancelled_at IS NULL AND m.date>=? AND m.date<?', m, practice, a, b)]);
  };
  const after = to ? to + '~' : '9999', net = ([a, ...b]) => a - b.reduce((n, x) => n + x, 0), money = v => ({ v: v / 100, s: 'money' });
  const accounts = await Promise.all([['cash', w.cash], ['card', w.card], ['usdt', w.wallet]].map(async ([m, name]) => { const start = net(await between(m, '0000', lo)), now = await between(m, lo, after); return [{ v: name }, money(start), ...now.slice(0, 4).map(money), money(-now[4] || 0), { v: (start + net(now)) / 100, s: 'total' }]; }));
  const period = from && to ? `${dmy(from)} – ${dmy(to)}` : from ? t('since', dmy(from)) : to ? t('till', dmy(to)) : w.all;
  const heads = (...k) => k.map((x, i) => ({ v: w[x], s: i ? 'headnum' : 'head' }));
  const first = { name: w.summary, widths: [34, 18, 16, 16, 18, 16, 16, 16], rows: [[{ v: w.report, s: 'title' }], ...(practice ? [[{ v: w.practice, s: 'bold' }]] : []), [{ v: `${w.person}: ${user.name}` }], [{ v: `${w.period}: ${period}` }], [],
    [{ v: w.accounts, s: 'bold' }], heads('account', 'before', 'received', 'handed', 'paid', 'spent', 'fixed', 'end'), ...accounts, [], [{ v: w.sheets, s: 'bold' }], heads('sheet', 'records', 'total'), ...sheets.map(s => [{ v: s.name }, { v: s.count }, money(s.sum)])] };
  return xlsx([first, ...sheets]);
}
