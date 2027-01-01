// Mustafa's screens: what happened to the money after Alex, everybody's balances and statements.
// The server checks every number again with the same formulas (account.js).
import { dlg, t, h, uuid, rub, cash, day, today, money, plain, sum, need, moneyInput, api, msg, toast, field, btn, form, pop, partyPick, say, route, sure, openEdit, handForm, expForm, takeFile } from './app.js';
import { CURS, FIXED, isPrince, toUsd, converted, passedOn, goodRate } from './account.js';
import { title, about, other, giver, taker } from './entry.js';

let book = { people: [], pair: null }; const load = async () => { book = await api('books'); };
const person = id => book.people.find(p => p.id === id), held = (id, cur) => person(id)?.sums[cur] || 0, rates = () => book.pair || FIXED;
const HOLD = ['holder', 'supplier'], USUAL = ['yogesh', 'gurmeet ji', 'rupin', 'manpreet', 'prince', 'spirit age'], usual = p => USUAL.includes(p.name.toLowerCase()); // shown also when nothing is left with them
const number = s => { s = String(s).replace(/\s/g, '').replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : 0; }, short = v => String(Number(v.toFixed(4)));
const rateInput = props => h('input', { inputmode: 'decimal', autocomplete: 'off', maxlength: 12, ...props });
// A row of buttons to choose one from; `list` holds [value, text].
function seg(legend, name, list, value, on = () => {}) {
  const el = h('fieldset', { class: 'seg' + (list.length > 3 ? ' many' : '') }, h('legend', {}, legend), list.map(([v, s]) => h('label', {}, h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => on() }), h('span', {}, s))));
  return { el, get: () => el.querySelector('input:checked')?.value, set: v => { const x = el.querySelector(`input[value="${v}"]`); if (x) x.checked = true; }, hide: (v, off) => { el.querySelector(`input[value="${v}"]`).closest('label').hidden = off; }, first: () => el.querySelector('input') };
}
const dateInput = v => h('input', { type: 'date', value: v || today(), max: today() }), noteInput = v => h('input', { maxlength: 500, value: v || '' });
// What a person has after this entry; red when we then owe them.
function after(el, name, left, cur) { const show = name && left !== null; el.hidden = !show; if (show) say(el, left < 0, t(left < 0 ? 'oweafter' : 'hasafter', name, cash(Math.abs(left), cur))); }
// Sends a new entry, or the change of an old one.
const send = async (m, id, body) => { await api(m ? `moves/${m.id}/edit` : 'moves', { id, ...body, ...(m && { v: m.edits }) }); dlg.close(); toast(t(m ? 'changedok' : 'saved1')); };
// What an entry that is being changed had taken from or given to this person, so that it isn't counted twice.
const undo = (m, id, cur) => !m ? 0 : (m.from_id === id && m.cur === cur ? m.amount : 0) - (m.to_id === id && m.keeps && m.to_cur === cur ? m.to_amount : 0);

// ---- roubles: converted, spent or passed on ----
async function happened(id, m, done = route) {
  try { await load(); } catch (e) { return toast(msg(e)); }
  const from = person(id), have = held(id, 'RUB') + undo(m, id, 'RUB'), key = uuid(), kinds = [['USDT', t('toUSDT')], ['USD', t('toUSD')], ['expense', t('asexp')], ...(from.role === 'collector' ? [] : [['pass', t('topass')]])];
  const what = seg(t('whathap'), 'hap', !m ? kinds : kinds.filter(k => m.kind === 'convert' ? CURS.includes(k[0]) : k[0] === m.kind), m?.kind === 'convert' ? m.got_cur : m?.kind, () => { autoGot = autoGot || !rate.value; calc(); });
  let autoGot = !m, autoRate = false;
  const amount = moneyInput({ value: plain(m ? m.amount : Math.max(0, have)), oninput: () => calc() }), costs = moneyInput({ value: plain(m?.costs), oninput: () => calc() });
  const rate = rateInput({ value: m?.rate ?? '', oninput: () => { autoRate = false; if (rate.value.trim()) autoGot = true; calc(); } }), got = moneyInput({ value: plain(m?.got), oninput: () => { autoGot = false; if (!rate.value.trim()) autoRate = true; if (!got.value.trim()) { autoGot = true; if (autoRate) rate.value = ''; autoRate = false; } calc(); } });
  const holders = partyPick(book.people.filter(p => p.role === 'holder'), () => calc()), others = partyPick(book.people.filter(p => p.role === 'collector' && p.id !== id), () => calc()); if (m?.kind === 'convert') holders.set(m.to_id); if (m?.kind === 'pass') others.set(m.to_id);
  const r1 = rateInput({ value: m?.rate_usdt ?? rates().usdt, oninput: () => calc() }), r2 = rateInput({ value: m?.rate_usd ?? rates().usd, oninput: () => calc() }), spent = h('input', { maxlength: 200, value: m?.what || '' }), date = dateInput(m?.date), note = noteInput(m?.note);
  const rateBox = field('', rate), gotBox = field('', got), inUsd = h('p', { class: 'ok' }), left = h('p', { role: 'status' });
  const costBox = field(t('costsrub'), costs, h('span', { class: 'soft' }, t('costshint'))), conv = h('div', { class: 'two' }, rateBox, gotBox), pair = h('div', { class: 'stack' }, h('div', { class: 'two' }, field(t('rateusdt'), r1), field(t('rateusd'), r2)), inUsd), spentBox = field(t('whatfor'), spent), whoBox = h('div', { class: 'stack' }, field(t('whonow'), holders.sel), holders.extra), passBox = h('div', { class: 'stack' }, field(t('whonow'), others.sel), others.extra);
  const pairOf = () => ({ usdt: number(r1.value), usd: number(r2.value) });
  function calc() {
    const k = what.get(), coin = CURS.includes(k), a = money(amount.value), c = money(costs.value); conv.hidden = costBox.hidden = whoBox.hidden = !coin; spentBox.hidden = k !== 'expense'; passBox.hidden = k !== 'pass';
    if (coin) {
      rateBox.firstChild.textContent = t('ratefor', k); gotBox.firstChild.textContent = t('gotcur', k);
      if (autoGot) { const r = number(rate.value); got.value = a > c && r ? plain(converted({ amount: a, costs: c, rate: r })) : ''; } else if (autoRate) { const g = money(got.value); rate.value = a > c && g ? short((a - c) / g) : ''; }
    }
    got.classList.toggle('auto', autoGot && !!got.value); rate.classList.toggle('auto', autoRate && !!rate.value);
    const prince = coin && k === 'USDT' && isPrince(holders.label()), g = money(got.value), p = pairOf(); pair.hidden = !prince; inUsd.textContent = prince && g && p.usdt && p.usd ? t('princekeeps', cash(toUsd(g, p), 'USD')) : '';
    after(left, k && from.name, a ? have - a : null, 'RUB');
  }
  calc();
  pop(`${t(m ? 'edit' : 'happened')}: ${from.name}`, form([what.el, h('div', { class: 'two' }, field(t('rubused'), amount), costBox), conv, spentBox, whoBox, pair, passBox, h('div', { class: 'two' }, field(t('odate'), date), field(t('note'), note)), left], async () => {
    const k = what.get(), a = money(amount.value), coin = CURS.includes(k); need(k, 'e_hap', what.first()); need(a, 'e_amount', amount); need(date.value, 'e_date', date); const base = { kind: coin ? 'convert' : k, from: { party_id: id }, amount: a, cur: 'RUB', date: date.value, note: note.value };
    if (coin) {
      const c = money(costs.value), r = number(rate.value); need(!costs.value.trim() || c || /^0+$/.test(costs.value.trim()), 'e_costs', costs); need(c < a, 'e_costs', costs); need(goodRate(r), 'e_rate', rate); need(money(got.value), 'e_amount', got); need(holders.ok(), 'e_party', holders.sel);
      const p = pairOf(), prince = k === 'USDT' && isPrince(holders.label()); if (prince) need(p.usdt && p.usd, 'e_pair', r1);
      await send(m, key, { ...base, costs: c, rate: r, got_cur: k, got: money(got.value), to: holders.get(), ...(prince && { rate_usdt: p.usdt, rate_usd: p.usd }) });
    } else if (k === 'expense') { need(spent.value.trim().length >= 2, 'e_what', spent); await send(m, key, { ...base, what: spent.value }); } else { need(others.ok(), 'e_party', others.sel); await send(m, key, { ...base, to: others.get() }); }
    done();
  }, t('saveo'), true));
}

// ---- USDT, USD and INR: given on to somebody, who keeps it for us or is paid ----
async function settle(id, cur, m, done = route) {
  try { await load(); } catch (e) { return toast(msg(e)); }
  const from = person(id), have = held(id, cur) + undo(m, id, cur), key = uuid(); let auto = !m;
  const who = partyPick(book.people.filter(p => p.id !== id && (HOLD.includes(p.role) || p.id === m?.to_id)), () => { if (!touched) pay.set(first()); calc(); }), prince = () => isPrince(who.label()); if (m) who.set(m.to_id);
  let touched = !!m; const first = () => prince() && cur === 'USDT' ? 'USD' : cur;
  const keeps = h('input', { type: 'checkbox', checked: m ? !!m.keeps : true, onchange: () => calc() }), keepText = h('span', { class: 'soft' }), pay = seg(t('givenin'), 'pay', CURS.map(c => [c, c]), m?.to_cur || cur, () => { touched = true; auto = true; rate.value = ''; calc(); });
  const amount = moneyInput({ value: plain(m ? m.amount : Math.max(0, have)), oninput: () => { auto = true; calc(); } }), costs = moneyInput({ value: m && !(m.cur === 'USDT' && m.to_cur === 'USD') ? plain(m.costs) : '', oninput: () => { auto = true; calc(); } }), given = moneyInput({ value: plain(m?.to_amount), oninput: () => { auto = !given.value.trim(); calc(); } });
  const r1 = rateInput({ value: m?.rate_usdt ?? rates().usdt, oninput: () => { auto = true; calc(); } }), r2 = rateInput({ value: m?.rate_usd ?? rates().usd, oninput: () => { auto = true; calc(); } }), rate = rateInput({ value: m?.rate ?? '', oninput: () => { auto = true; calc(); } }), date = dateInput(m?.date), note = noteInput(m?.note);
  const hint = h('span', { class: 'soft num' }), givenBox = field('', given, hint), costsBox = field(t('costsin', cur), costs, h('span', { class: 'soft' }, t('costsout'))), rateBox = field('', rate), pair = h('div', { class: 'two' }, field(t('rateusdt'), r1), field(t('rateusd'), r2)), left = h('p', { role: 'status' }), right = h('p', { role: 'status' });
  const state = () => { const to = pay.get(), inr = cur === 'INR' || to === 'INR'; return { to, same: to === cur, inr, down: cur === 'USDT' && to === 'USD', a: money(amount.value), c: cur === 'USDT' && to === 'USD' ? 0 : money(costs.value), rate: number(rate.value), r: { usdt: number(r1.value), usd: number(r2.value) } }; };
  function calc() {
    pay.hide('USDT', prince() && keeps.checked); if (prince() && keeps.checked && pay.get() === 'USDT') { pay.set('USD'); auto = true; }
    const s = state(), ready = s.a > s.c && (s.same || (s.inr ? s.rate : s.r.usdt && s.r.usd)), exact = ready ? passedOn({ cur, pay: s.to, amount: s.a, costs: s.c, rate: s.rate, r: s.r }) : 0;
    pair.hidden = s.same || s.inr; rateBox.hidden = s.same || !s.inr; costsBox.hidden = s.down; rateBox.firstChild.textContent = t('rateinr', cur === 'INR' ? s.to : cur); givenBox.firstChild.textContent = t('amountgiven', s.to); givenBox.hidden = s.same && !s.c;
    given.readOnly = s.same; if (auto || s.same) given.value = plain(exact); given.classList.toggle('auto', auto && !!exact);
    const base = s.c ? `(${plain(s.a)} − ${plain(s.c)})` : plain(s.a), n = (x, y) => `${x} ${y} = ${plain(exact)}`;
    hint.textContent = !exact ? '' : s.same ? n(base, '').replace('  ', ' ') : s.inr ? n(base, s.to === 'INR' ? '× ' + s.rate : '÷ ' + s.rate) : s.down ? n(base, `× ${s.r.usdt} ÷ ${s.r.usd}`) : n(base, `× ${s.r.usd} ÷ ${s.r.usdt}`);
    keepText.textContent = t(keeps.checked ? 'keepyes' : 'keepno'); after(left, from.name, s.a ? have - s.a : null, cur);
    const to = Number(who.sel.value); after(right, keeps.checked && who.ok() && who.label(), money(given.value) ? (to ? held(to, s.to) + undo(m, to, s.to) : 0) + money(given.value) : null, s.to);
  }
  calc();
  pop(m ? `${t('edit')}: ${from.name}` : `${t(have > 0 ? 'dosettle' : 'dopay')}: ${from.name}, ${cash(have, cur)}`, form([field(t('settleto'), who.sel), who.extra, h('label', { class: 'check' }, keeps, h('span', {}, t('theykeep'), keepText)), pay.el, h('div', { class: 'two' }, field(t('amountof', cur), amount), costsBox), pair, rateBox, givenBox, h('div', { class: 'two' }, field(t('odate'), date), field(t('note'), note)), left, right], async () => {
    const s = state(); need(who.ok(), 'e_whom', who.sel); need(s.a, 'e_amount', amount); need(!costs.value.trim() || s.down || s.c || /^0+$/.test(costs.value.trim()), 'e_costs', costs); need(s.c < s.a, 'e_costs', costs); if (!s.same) s.inr ? need(s.rate, 'e_rate_any', rate) : need(s.r.usdt && s.r.usd, 'e_pair', r1); need(money(given.value), 'e_amount', given); need(date.value, 'e_date', date);
    await send(m, key, { kind: 'settle', from: { party_id: id }, cur, amount: s.a, costs: s.c, to: who.get(), keeps: keeps.checked, pay: s.to, given: money(given.value), date: date.value, note: note.value, ...(!s.same && (s.inr ? { rate: s.rate } : { rate_usdt: s.r.usdt, rate_usd: s.r.usd })) }); done();
  }, t('saveo'), true));
}

// ---- goods received close the account of a supplier ----
async function goods(id, cur, m, done = route) {
  try { await load(); } catch (e) { return toast(msg(e)); }
  const from = person(id), have = held(id, cur) + undo(m, id, cur), key = uuid(), amount = moneyInput({ value: plain(m ? m.amount : Math.max(0, have)), oninput: () => calc() }), what = h('textarea', { rows: 2, maxlength: 300, value: m?.what || '' }), date = dateInput(m?.date), note = noteInput(m?.note), left = h('p', { role: 'status' });
  const calc = () => { const a = money(amount.value); after(left, from.name, a ? have - a : null, cur); if (a && a === have) { left.textContent = t('goodsclose'); left.className = 'ok'; } }; calc();
  pop(t('goodsof', from.name), form([h('div', { class: 'two' }, field(t('amountof', cur), amount), field(t('odate'), date)), field(t('goodswhat'), what), field(t('note'), note), left], async () => {
    need(money(amount.value), 'e_amount', amount); need(what.value.trim().length >= 2, 'e_goods', what); need(date.value, 'e_date', date); await send(m, key, { kind: 'goods', from: { party_id: id }, cur, amount: money(amount.value), what: what.value, date: date.value, note: note.value }); done();
  }, t('saveo'), true));
}

// ---- to settle ----
async function viewSettle(root) {
  await load(); const people = book.people, line = (p, v, cur, ...acts) => h('div', {}, h('span', { class: 'holder' }, h('a', { href: '#statement', onclick: () => { picked.party = String(p.id); } }, p.name)), h('div', { class: 'hold' }, h('b', { class: 'num' + (v < 0 ? ' warn' : '') }, cash(v, cur)), acts));
  const rubles = people.filter(p => !p.purse && (p.sums.RUB || p.role === 'collector' && usual(p))), fx = [];
  for (const p of people) { const own = CURS.filter(c => p.sums[c]); if (!own.length && HOLD.includes(p.role) && usual(p)) own.push(p.role === 'supplier' || isPrince(p.name) ? 'USD' : 'USDT'); for (const c of own) fx.push([p, c]); }
  root.append(h('h1', {}, t('settle')), h('h2', { class: 'tight' }, t('t_rub')), h('div', { class: 'list' }, rubles.map(p => line(p, p.sums.RUB || 0, 'RUB', btn(t('happened'), () => happened(p.id))))),
    h('h2', {}, t('t_fx')), h('div', { class: 'list' }, fx.map(([p, c]) => { const v = p.sums[c] || 0; return line(p, v, c, p.role === 'supplier' && btn(t('goodsin'), () => goods(p.id, c)), btn(t(v > 0 ? 'dosettle' : 'dopay'), () => settle(p.id, c))); })),
    h('h2', {}, t('t_alex')), h('div', { class: 'list' }, people.filter(p => p.purse === 'cash' || p.purse === 'card').map(p => line(p, p.sums.RUB || 0, 'RUB'))), outsideBox());
}
// Payments in MoySklad that Alex did not enter. The list comes by itself, so the rest of the screen never waits for MoySklad.
let since = '2027-01-01'; try { since = localStorage.since || since; } catch {}
function outsideBox() {
  const MAX = 100, box = h('div', {}), bar = h('div', { class: 'end stick', hidden: true }), on = new Set(); let l = [], q = '', seq = 0;
  const shown = () => { const s = q.toLowerCase(); return l.filter(x => !s || [x.agent, x.name, x.owner, x.office, x.note, x.left / 100].join(' ').toLowerCase().includes(s)); }, chosen = () => l.filter(x => on.has(x.id));
  function draw() {
    const all = shown(), part = all.slice(0, MAX);
    box.replaceChildren(...(part.length ? [h('div', { class: 'line' }, h('p', { class: 'soft' }, t('count', all.length) + ' · ' + rub(sum(all, x => x.left)) + (all.length > MAX ? '. ' + t('outmore', MAX, all.length) : '')), btn(t(part.every(x => on.has(x.id)) ? 'outclear' : 'outall'), () => { const every = part.every(x => on.has(x.id)); for (const x of part) every ? on.delete(x.id) : on.add(x.id); draw(); }, 'plain')),
      h('div', { class: 'list' }, part.map(x => h('label', { class: 'pickrow' }, h('input', { type: 'checkbox', checked: on.has(x.id), onchange: e => { e.target.checked ? on.add(x.id) : on.delete(x.id); foot(); } }), h('span', { class: 'fname' }, h('b', {}, x.agent), h('span', { class: 'soft' }, [day(x.date), '№ ' + x.name, x.office, x.owner && t('outby', x.owner), x.left < x.sum && t('outleft', rub(x.left), rub(x.sum)), x.note].filter(Boolean).join(' · '))), h('b', { class: 'num' }, rub(x.left)))))] : [h('p', { class: 'soft' }, q ? t('none') : t('outnone'))])); foot();
  }
  function foot() { const c = chosen(); bar.hidden = !c.length; bar.replaceChildren(h('p', { class: 'next', role: 'status' }, t('outpicked', c.length, rub(sum(c, x => x.left)))), btn(t('outskip'), () => ask('skip')), btn(t('outwho'), () => ask('outside'), 'main')); }
  async function look() { const my = ++seq; on.clear(); bar.hidden = true; box.replaceChildren(h('p', { class: 'soft' }, t('loading'))); try { const r = await api('outside?from=' + since); if (my !== seq) return; l = r; draw(); } catch (e) { if (my === seq) box.replaceChildren(h('p', { class: 'err' }, msg(e)), btn(t('retry'), look)); } }
  function ask(kind) {
    const c = chosen(), items = c.map(x => ({ id: uuid(), ms_id: x.id, amount: x.left })), who = partyPick(book.people.filter(p => !p.purse && ['collector', 'card'].includes(p.role))), amount = moneyInput({ value: plain(c[0].left) }), why = kind === 'skip' ? h('textarea', { rows: 2, maxlength: 300 }) : noteInput(), one = c.length === 1;
    pop(t(kind === 'skip' ? 'outskip' : 'outwho'), h('p', { class: 'total' }, rub(sum(c, x => x.left))), h('p', { class: 'soft pad' }, one ? `${c[0].agent} · ${day(c[0].date)} · № ${c[0].name}` : t('count', c.length)), form([kind === 'outside' && [field(t('settleto1'), who.sel), who.extra], one && field(t('amount'), amount), field(t(kind === 'skip' ? 'outwhy' : 'note'), why)], async () => {
      if (kind === 'outside') need(who.ok(), 'e_party', who.sel); else need(why.value.trim().length >= 3, 'e_why', why);
      if (one) { const v = money(amount.value); need(v, 'e_amount', amount); need(v <= c[0].left, 'e_over_payment', amount); items[0].amount = v; }
      for (let i = 0; i < items.length; i += 30) await api('outside', { kind, to: who.get(), note: why.value, items: items.slice(i, i + 30) }); // once more after an error is safe: each has its own number
      dlg.close(); toast(t('outdone', c.length)); route();
    }, t('saveo'), true));
  }
  let wait; look();
  return h('section', {}, h('h2', {}, t('t_out')), h('div', { class: 'bar' }, field(t('outfrom'), h('input', { type: 'date', value: since, max: today(), onchange: e => { if (!e.target.value) return; since = e.target.value; try { localStorage.since = since; } catch {} look(); } })), h('input', { type: 'search', placeholder: t('find'), 'aria-label': t('find'), oninput: e => { q = e.target.value.trim(); clearTimeout(wait); wait = setTimeout(() => l.length && draw(), 200); } })), box, bar);
}

// ---- balances of everybody ----
async function viewBalances(root) {
  await load(); const ALL = [...CURS, 'RUB'], rows = book.people.filter(p => ALL.some(c => p.sums[c]) || p.purse || usual(p)), cell = v => h('td', { class: 'num' + (v < 0 ? ' warn' : v ? '' : ' soft') }, v ? cash(v, '').trim() : '–');
  root.append(h('h1', {}, t('balances')), h('p', { class: 'soft pad' }, t('bal_note')), h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, t('bal_who')), ALL.map(c => h('th', { class: 'num' }, c)))),
    h('tbody', {}, rows.map(p => h('tr', {}, h('th', { scope: 'row' }, h('a', { href: '#statement', onclick: () => { picked.party = String(p.id); } }, p.name)), ALL.map(c => cell(p.sums[c] || 0))))),
    h('tfoot', {}, h('tr', {}, h('th', {}, t('bal_total')), ALL.map(c => cell(sum(book.people, p => p.sums[c] || 0))))))));
}

// ---- statement: one person's account, or everything ----
const picked = { party: '', from: '', to: '', q: '', off: false }; // stays while other tabs are open
async function viewStatement(root) {
  const people = await api('parties'), iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10), [y, m] = today().split('-').map(Number), PERIODS = { all: ['', ''], month: [iso(y, m - 1, 1), today()], last: [iso(y, m - 2, 1), iso(y, m - 1, 0)], year: [iso(y, 0, 1), today()] };
  const who = h('select', { onchange: () => { picked.party = who.value; again(0); } }, h('option', { value: '' }, t('everyone')), people.map(p => h('option', { value: p.id, selected: String(p.id) === picked.party }, p.name)));
  const from = h('input', { type: 'date', value: picked.from, oninput: () => { picked.from = from.value; again(); } }), to = h('input', { type: 'date', value: picked.to, oninput: () => { picked.to = to.value; again(); } });
  const quick = h('div', { class: 'chips', role: 'group', 'aria-label': t('period') }, Object.entries(PERIODS).map(([k, v]) => h('button', { type: 'button', class: 'chip', 'data-k': k, onclick: () => { [from.value, to.value] = [picked.from, picked.to] = v; again(0); } }, t('p_' + k))));
  const search = h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), value: picked.q, oninput: () => { picked.q = search.value.trim(); again(); } }), off = h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: picked.off, onchange: e => { picked.off = e.target.checked; again(0); } }), t('removedtoo'));
  const box = h('div', {}), get = btn(t('r_get'), async () => { get.disabled = true; try { await takeFile('statement.xlsx', { party: picked.party, from: picked.from, to: picked.to }); } catch (e) { toast(msg(e)); } get.disabled = false; }); let limit = 100, seq = 0, timer;
  const again = (ms = 300) => { limit = 100; clearTimeout(timer); timer = setTimeout(() => look().catch(e => box.replaceChildren(h('p', { class: 'err' }, msg(e)))), ms); };
  const what = e => h('td', {}, h('button', { type: 'button', class: 'plain what', onclick: () => details(e) }, title(e, t)), h('span', { class: 'soft' }, [h('span', { class: 'mob' }, day(e.date) + ' · '), [other(e), ...about(e, t, cash), e.note, e.ms_name && '№ ' + e.ms_name, e.off ? t('c_removed') : e.edits > 0 && t('c_edited')].filter(Boolean).join(' · ')]));
  const sumline = (k, v, cur, cls) => h('div', {}, t(k), h('b', { class: 'num' + (v < 0 ? ' warn' : '') + (cls || '') }, cash(v, cur)));
  async function look() {
    const my = ++seq; quick.querySelectorAll('button').forEach(b => { const v = PERIODS[b.dataset.k]; b.setAttribute('aria-pressed', String(v[0] === picked.from && v[1] === picked.to)); }); search.hidden = !!picked.party;
    const r = await api('statement?' + new URLSearchParams({ party: picked.party, from: picked.from, to: picked.to, q: picked.party ? '' : picked.q, off: picked.off ? '1' : '', limit })); if (my !== seq) return;
    if (r.person) return box.replaceChildren(...(r.books.length ? r.books.map(b => h('section', {}, h('h2', {}, `${r.person.name}, ${b.cur}`), h('div', { class: 'four' }, sumline('c_opening', b.opening, b.cur), sumline('c_in', b.in, b.cur), sumline('c_out', b.out, b.cur), sumline('c_closing', b.closing, b.cur)),
      b.rows.length ? h('div', { class: 'scroll' }, h('table', { class: 'acc' }, h('thead', {}, h('tr', {}, h('th', { class: 'dat' }, t('odate')), h('th', {}, t('c_what')), h('th', { class: 'num side1' }, t('c_in')), h('th', { class: 'num side1' }, t('c_out')), h('th', { class: 'num side2' }, t('f_amount')), h('th', { class: 'num' }, t('c_balance')))),
        h('tbody', {}, b.rows.map(e => h('tr', { class: e.off ? 'gonerow' : '' }, h('td', { class: 'dat' }, day(e.date)), what(e), h('td', { class: 'num side1' }, e.side === 'in' && cash(e.amount, '').trim()), h('td', { class: 'num side1' }, e.side === 'out' && cash(e.amount, '').trim()), h('td', { class: 'num side2' }, (e.side === 'in' ? '+' : '−') + cash(e.amount, '').trim()), h('td', { class: 'num' + (e.balance < 0 ? ' warn' : '') }, cash(e.balance, '').trim())))))) : h('p', { class: 'soft pad' }, t('nobooks')))) : [h('p', { class: 'soft' }, t('nobooks'))]));
    box.replaceChildren(h('p', { class: 'soft pad' }, t('entries', r.total)), ...(r.total ? [h('div', { class: 'scroll' }, h('table', { class: 'acc' }, h('thead', {}, h('tr', {}, h('th', { class: 'dat' }, t('odate')), h('th', {}, t('c_what')), h('th', { class: 'num' }, t('c_out')), h('th', { class: 'num' }, t('c_in')))), h('tbody', {}, r.entries.map(e => h('tr', { class: e.off ? 'gonerow' : '' }, h('td', { class: 'dat' }, day(e.date)), what(e), h('td', { class: 'num' }, e.from_id && cash(e.from_amount, e.from_cur)), h('td', { class: 'num' }, e.to_id && cash(e.to_amount, e.to_cur)))))))] : [h('p', { class: 'soft' }, t('none'))]), ...(r.total > r.entries.length && limit < 1000 ? [btn(t('more'), () => { limit += 200; look().catch(e => toast(msg(e))); })] : []));
  }
  root.append(h('div', { class: 'line head' }, h('h1', {}, t('statement')), get), h('div', { class: 'stack' }, h('div', { class: 'three' }, field(t('person'), who), field(t('r_from'), from), field(t('r_to'), to)), h('div', { class: 'line' }, quick, off), search), box); await look();
}
// One entry with everything known about it: what it says, who entered and changed it, and the buttons to change or remove it.
const MADE = ['payment', 'payout', 'handover', 'expense', 'convert', 'pass', 'settle', 'goods', 'adjust', 'outside', 'skip'], AMOUNTS = ['amount', 'usdt', 'costs', 'got', 'to_amount'];
async function details(e) {
  let past = []; try { past = await api('history?ref=' + encodeURIComponent(e.id)); } catch (x) { return toast(msg(x)); }
  const line = (k, v) => v && h('div', {}, h('dt', {}, k), h('dd', {}, v)), val = (k, v) => v == null || v === '' ? '–' : AMOUNTS.includes(k) ? plain(v) || '0' : k === 'keeps' ? t(v ? 'yes1' : 'no1') : k === 'date' ? day(v) : k === 'method' ? t(v) : String(v), when = at => new Date(at).toLocaleString(document.documentElement.lang === 'ru' ? 'ru-RU' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const act = a => t(MADE.includes(a) ? 'h_made' : a === 'edit' ? 'h_edit' : a.startsWith('ms_') ? 'h_ms' : a === 'retry' ? 'h_retry' : 'h_removed');
  const open = async go => { try { await go(); } catch (x) { toast(msg(x)); } };
  const change = () => open(async () => {
    if (e.type === 'move') return editMove(await api('moves/' + e.id));
    if (e.type === 'expense') return expForm(await api('expense?id=' + e.id), route);
    if (e.type === 'hand') return handForm({}, 0, { ...await api('handover?id=' + e.id), party: e.to_name });
    const p = await api('payment?id=' + e.id); if (p.ms.gone || !['sent', 'error', 'practice'].includes(p.ms.status)) return toast(t('editms')); dlg.close(); openEdit(p);
  }), path = { move: `moves/${e.id}/remove`, expense: `expenses/${e.id}/remove`, hand: `handovers/${e.id}/remove` }[e.type];
  pop(title(e, t), e.off > 0 && h('p', { class: 'err pad' }, t('nowremoved')), h('dl', {}, line(t('odate'), day(e.date)), line(t('r_from'), giver(e) + (e.from_id ? `: −${cash(e.from_amount, e.from_cur)}` : '')), line(t('r_to'), taker(e) + (e.to_id ? `: +${cash(e.to_amount, e.to_cur)}` : '')), line(t('details'), about(e, t, cash).join(' · ')), line(t('notes'), e.note), line(t('c_ms'), e.ms_name)),
    h('h3', {}, t('history')), h('ul', { class: 'past' }, past.map(x => h('li', {}, h('b', {}, act(x.action)), h('span', { class: 'soft' }, ` · ${x.by || 'MoySklad'} · ${when(x.at)}`), x.action === 'edit' && Object.entries(x.detail || {}).map(([k, [was, is]]) => h('div', {}, t('f_' + k) + ': ', h('span', { class: 'was' }, val(k, was)), ' → ' + val(k, is)))))),
    h('div', { class: 'end' }, !e.off && path && btn(t('remove'), () => sure(t('suremove'), path, route), 'plain danger'), btn(t('close'), () => dlg.close()), !e.off && btn(t('edit'), change, 'main')));
}
function editMove(m) {
  if (['convert', 'expense', 'pass'].includes(m.kind) && m.cur === 'RUB') return happened(m.from_id, m);
  if (m.kind === 'settle') return settle(m.from_id, m.cur, m); if (m.kind === 'goods') return goods(m.from_id, m.cur, m);
  if (m.kind === 'adjust') return fixForm(m);
  return api('books').then(b => { // a payment that Alex did not enter
    book = b; const who = partyPick(b.people.filter(p => !p.purse && (['collector', 'card'].includes(p.role) || p.id === m.to_id))), skip = m.kind === 'skip', amount = moneyInput({ value: plain(m.to_amount) }), date = dateInput(m.date), note = h('textarea', { rows: 2, maxlength: 300, value: m.note }); who.set(m.to_id);
    pop(`${m.agent_name} · № ${m.ms_name}`, form([!skip && [field(t('settleto1'), who.sel), who.extra, field(t('amount'), amount)], field(t('odate'), date), field(t(skip ? 'outwhy' : 'note'), note)], async () => {
      need(date.value, 'e_date', date); if (skip) need(note.value.trim().length >= 3, 'e_why', note); else { need(who.ok(), 'e_party', who.sel); need(money(amount.value), 'e_amount', amount); } await send(m, null, { to: who.get(), amount: money(amount.value), date: date.value, note: note.value }); route();
    }, t('saveo'), true));
  });
}

// ---- adjustments of a balance ----
function fixFields(m, root) {
  const key = uuid(), who = h('select', { onchange: () => calc() }, h('option', { value: '' }, t('choose')), book.people.map(p => h('option', { value: p.id, selected: p.id === (m?.from_id || m?.to_id) }, p.name))), dir = seg(t('fixdir'), 'dir', [['add', t('add')], ['less', t('less')]], m && (m.to_id ? 'add' : 'less'), () => calc()), cur = seg(t('fixcur'), 'fixcur', ['RUB', ...CURS].map(c => [c, c]), m ? m.cur || m.to_cur : 'RUB', () => calc());
  const amount = moneyInput({ value: plain(m && (m.to_amount || m.amount)), oninput: () => calc() }), date = dateInput(m?.date), note = h('textarea', { rows: 2, maxlength: 500, value: m?.note || '', oninput: () => calc() }), next = h('p', { role: 'status', class: 'next' });
  function calc() {
    const p = person(Number(who.value)); if (p?.purse) cur.set(p.purse === 'usdt' ? 'USDT' : 'RUB'); cur.el.querySelectorAll('input').forEach(x => { x.disabled = !!p?.purse && !x.checked; });
    const c = cur.get(), a = money(amount.value), todo = !p ? t('n_person') : !dir.get() ? t('n_dir') : !a ? t('n_amount') : note.value.trim().length < 3 ? t('n_reason') : '', was = p ? held(p.id, c) + undo(m, p.id, c) : 0;
    next.textContent = p && a && dir.get() ? t('fixecho', p.name, cash(was, c), cash(was + (dir.get() === 'add' ? a : -a), c)) + (todo ? '. ' + todo : '') : todo; next.className = 'next ' + (todo ? 'soft' : 'ok'); if (root) root.dirty = !!(who.value || amount.value.trim() || note.value.trim());
  }
  calc();
  return { next, list: [h('div', { class: 'two' }, field(t('fixwho'), who), dir.el), cur.el, h('div', { class: 'two' }, field(t('f_amount'), amount), field(t('odate'), date)), field(t('fixwhy'), note)], save: async () => {
    need(who.value, 'e_whom', who); need(dir.get(), 'e_dir', dir.first()); need(money(amount.value), 'e_amount', amount); need(date.value, 'e_date', date); need(note.value.trim().length >= 3, 'e_why', note); await send(m, key, { kind: 'adjust', to: { party_id: Number(who.value) }, dir: dir.get(), cur: cur.get(), amount: money(amount.value), date: date.value, note: note.value });
  } };
}
async function fixForm(m) { await load(); const f = fixFields(m); pop(t('k_adjust'), form([...f.list, f.next], async () => { await f.save(); route(); }, t('saveo'), true)); }
async function viewFixes(root) {
  await load(); const f = fixFields(null, root), r = await api('statement?kind=adjust&limit=200');
  root.append(h('h1', {}, t('fixes')), h('p', { class: 'soft pad' }, t('fixhint')), form(f.list, async () => { await f.save(); root.dirty = false; route(); }, t('savefix'), false, f.next), h('h2', {}, t('fixlist')),
    r.total ? h('div', { class: 'list' }, r.entries.map(e => { const v = e.to_id ? e.to_amount : -e.from_amount, c = e.to_cur || e.from_cur; return h('div', {}, h('span', { class: 'fname' }, h('b', {}, e.to_name || e.from_name), h('span', { class: 'soft' }, ` · ${day(e.date)} · ${e.note}`)), h('b', { class: 'num' }, (v > 0 ? '+' : '') + cash(v, c)), btn(t('details'), () => details(e), 'plain tiny')); })) : h('p', { class: 'soft' }, t('none')));
}
export const ADMIN_VIEWS = { settle: viewSettle, balances: viewBalances, statement: viewStatement, fixes: viewFixes };
