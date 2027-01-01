import { T } from './i18n.js';
import { ADMIN_VIEWS } from './admin.js';
import { readAccount, cardNote, CARD_NOTE, CARD_OUT, WALLET, HOLDERS, goodRate, solve, spaced, usdtNote } from './account.js';

// ---- small helpers; every value is set as text, never as markup ----
const $ = s => document.querySelector(s), app = $('#app'), dlg = $('#dlg');
let me = null, lang = 'en';
try { lang = localStorage.lang || (navigator.language.startsWith('ru') ? 'ru' : 'en'); } catch {}
const t = (k, ...a) => (T[lang][k] ?? T.en[k] ?? k).replace(/\{(\d)\}/g, (_, i) => a[i]);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false));
  return e;
}
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
const rub = c => new Intl.NumberFormat(lang === 'ru' ? 'ru-RU' : 'en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(c / 100) + ' ₽';
const day = d => new Date(d + 'T12:00').toLocaleDateString(lang === 'ru' ? 'ru-RU' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
function money(s) { // "1 234,50", "1,234.50", "1234" -> 123450 kopecks; 0 if unreadable
  s = String(s).replace(/[\s\u00a0₽]/g, ''); if (!/^[\d.,]+$/.test(s)) return 0;
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const v = Math.round(Number(s) * 100); return Number.isSafeInteger(v) && v > 0 ? v : 0;
}
// 123450050 -> "1 234 500.50": the spaces make a wrong number of zeros easy to see, and money() reads it back.
const plain = c => c ? spaced(c) : '';
const cash = (c, cur) => cur === 'RUB' ? rub(c) : rub(c).replace('₽', cur), usd = c => cash(c, 'USDT');
const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);

class Err extends Error {}
const need = (ok, k, el) => { // el is the field to correct
  if (ok) return;
  if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); el.addEventListener('input', () => el.removeAttribute('aria-invalid'), { once: true }); }
  throw new Err(t(k));
};
const moneyInput = ({ oninput, ...props }) => {
  // The thousands are spaced while typing, as long as the cursor is at the end.
  const group = () => { const s = e.value.replace(/\s/g, ''); if (e.selectionStart === e.value.length && /^\d+([.,]\d{0,2})?$/.test(s)) e.value = s.replace(/^\d+/, d => d.replace(/\B(?=(\d{3})+$)/g, ' ')); };
  const e = h('input', { inputmode: 'decimal', autocomplete: 'off', ...props, oninput: () => { group(); oninput?.(); } }); e.addEventListener('blur', () => { const v = money(e.value); if (v) e.value = plain(v); }); return e; };
// One file goes up at a time; sending the same one again after a lost answer changes nothing.
async function upload(x) {
  let r, j; try { r = await fetch('/api/files?' + new URLSearchParams({ id: x.id, name: x.file.name || 'screenshot' }), { method: 'POST', headers: { 'Content-Type': x.file.type }, body: x.file }); j = await r.json(); } catch { throw new Err(t('e_net')); }
  if (!r.ok) throw new Err(t('e_' + j.error) + ' (' + x.file.name + ')'); return x.id;
}
async function api(path, body) {
  let r, j;
  try {
    r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    j = await r.json();
  } catch { throw new Err(t('e_net')); }
  if (r.ok) return j;
  if (r.status === 401 && me) { me = null; dlg.close(); route(); }
  throw Object.assign(new Err(t('e_' + j.error) + (j.detail && ['ms_other', 'ms_denied'].includes(j.error) ? ' (' + j.detail + ')' : '')), { code: j.error });
}
const msg = e => { if (e instanceof Err) return e.message; console.error(e); return t('e_server'); };
let toastTimer;
const toast = s => { const e = $('#toast'); e.textContent = s; e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { e.hidden = true; }, 6000); };
const field = (label, el, hint) => h('label', {}, label, el, hint);
const btn = (s, onclick, cls, type = 'button') => h('button', { type, class: cls, onclick }, s);
function form(fields, go, label, cancel, lead) { // shows its own error and cannot be sent twice
  const err = h('p', { class: 'err', role: 'alert' }), b = btn(label, null, 'main', 'submit');
  const clear = () => { err.textContent = ''; }; // an old error goes away as soon as something is changed
  return h('form', { novalidate: true, oninput: clear, onclick: clear, onsubmit: async e => {
    e.preventDefault(); if (b.disabled) return;
    b.disabled = true; b.textContent = t('saving'); err.textContent = '';
    try { await go(); } catch (x) { err.textContent = msg(x); }
    b.disabled = false; b.textContent = label;
  } }, fields, err, h('div', { class: 'end' + (lead ? ' stick' : '') }, lead, cancel && btn(cancel === true ? t('cancel') : cancel, () => dlg.close()), b));
}
const pop = (title, ...x) => { dlg.replaceChildren(h('h2', {}, title), ...x.filter(Boolean)); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; };
function partyPick(parties, changed = () => {}) {
  const name = h('input', { maxlength: 80, 'aria-label': t('name'), placeholder: t('name'), oninput: () => changed() }), extra = h('div', { class: 'wide', hidden: true }, name);
  const sel = h('select', { onchange: () => { extra.hidden = sel.value !== '+'; if (!extra.hidden) name.focus(); changed(); } },
    h('option', { value: '' }, t('choose')), parties.map(p => h('option', { value: p.id }, p.name)), h('option', { value: '+' }, t('other')));
  return { sel, extra, set: id => { sel.value = id ?? ''; }, get: () => sel.value === '+' ? { party_name: name.value } : { party_id: Number(sel.value) || undefined }, ok: () => sel.value === '+' ? !!name.value.trim() : !!sel.value,
    label: () => sel.value === '+' ? name.value.trim() : sel.selectedOptions[0].textContent };
}
const say = (e, bad, s) => { e.textContent = s; e.className = bad ? 'warn' : 'soft'; };
const saveText = (ms, out) => ms.status === 'sent' ? t(out ? 'savedout' : 'savedms', ms.name || '') : ms.status === 'error' ? t('savederr') : ms.status === 'queued' ? t('savedq') : t('saved');

// ---- new payment ----
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const BANKS = ['Alfa', 'Sber', 'T-Bank', 'VTB', 'Ozon Bank', 'Raiffeisen', 'Gazprombank', 'Yandex Bank', 'Sovcombank', 'MTS Bank', 'PSB'];
const row = (k, ...v) => h('div', {}, h('dt', {}, k), h('dd', {}, v)); // one line of the last check before saving
function officePick(off, chosen = off.usual) {
  const el = h('fieldset', { class: 'seg' }, h('legend', {}, t('office')), off.offices.map(o => h('label', {}, h('input', { type: 'radio', name: 'office', value: o.id, checked: o.id === chosen }), h('span', {}, o.name))));
  return { el, get: () => off.offices.find(o => o.id === el.querySelector('input:checked')?.value) };
}
function datePick(start = today()) {
  const late = h('span', { class: 'warn', hidden: start === today() }, t('notodaylong'));
  return [h('input', { type: 'date', id: 'date', value: start, max: today(), oninput: e => { late.hidden = !e.target.value || e.target.value === today(); } }), late];
}
// Proof of the transfer: chosen, dropped on the field, or pasted as a screenshot.
function proofPick(root, changed, on = () => true) {
  let l = []; const list = h('div', { class: 'proofs' }), err = h('p', { class: 'warn', role: 'alert', hidden: true });
  const picker = h('input', { type: 'file', id: 'proof', multiple: true, accept: TYPES.join(','), onchange: () => { add([...picker.files]); picker.value = ''; } });
  function add(files) {
    let wrong = '';
    for (const file of files) { if (!TYPES.includes(file.type)) wrong = t('e_file_type'); else if (file.size > 10 * 2 ** 20) wrong = t('e_file_size'); else if (l.length >= 5) wrong = t('e_files'); else l.push({ id: uuid(), file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : '' }); }
    err.textContent = wrong; err.hidden = !wrong; draw();
  }
  function draw() {
    list.replaceChildren(...l.map(x => h('div', { class: 'proof' }, x.url ? h('img', { src: x.url, alt: '' }) : h('span', { class: 'pdf' }, 'PDF'), h('span', { class: 'fname' }, x.file.name || 'screenshot'), btn(t('remove'), () => { l = l.filter(y => y !== x); if (x.url) URL.revokeObjectURL(x.url); draw(); }, 'plain tiny')))); changed();
  }
  root.addEventListener('paste', e => { const f = [...e.clipboardData.files]; if (on() && f.length) { e.preventDefault(); add(f); } });
  return { el: h('div', { class: 'box' }, field(t('proof'), picker, h('span', { class: 'soft' }, t('proofhint'))), err, list), count: () => l.length, ids: () => l.map(x => x.id),
    row: () => row(t('proofs'), l.length ? l.map(x => h('div', {}, x.file.name || 'screenshot')) : h('span', { class: 'warn' }, t('noproof'))),
    send: async () => { for (const x of l) if (!x.up) { await upload(x); x.up = true; } } };
}
// The orders or invoices that a payment is for, oldest first. Ticked ones share the payment unless an amount was typed by hand.
// `words` are the texts for orders or for invoices; `changed` must call spread().
function linkBox(total, changed, words) {
  let rows = []; const el = h('div', { class: 'box', hidden: true }), meter = h('div', { class: 'meter', hidden: true }), ticked = () => rows.filter(x => x.on.checked);
  const fill = btn(t('fill'), () => { // ticks the oldest ones until the payment is used up
    let left = total();
    for (const x of rows) { x.typed = false; tick(x, left > 0); left -= Math.min(left, x.due); }
    changed();
  });
  function tick(x, on) { x.on.checked = on; x.side.hidden = !on; x.el.classList.toggle('on', on); if (!on) { x.amt.value = ''; x.typed = false; } }
  function build(o) {
    const x = { ...o, typed: false, after: h('span', { class: 'soft' }) };
    x.amt = moneyInput({ 'aria-label': t(words.amt, o.name), oninput: () => { x.typed = true; changed(); },
      onchange: () => { if (!x.amt.value.trim()) { x.typed = false; changed(); } } }); // left empty: filled in automatically again
    x.on = h('input', { type: 'checkbox', id: 'o-' + o.id, onchange: () => { x.typed = false; tick(x, x.on.checked); changed(); } });
    x.side = h('div', { class: 'side', hidden: true }, x.amt, x.after);
    x.el = h('div', { class: 'inv' }, x.on, h('label', { for: x.on.id }, h('span', { class: 'line' }, h('span', {}, t(words.name, x.name)), h('span', { class: 'num' }, t('due', rub(x.due)))), h('span', { class: 'soft' }, words.about(x).filter(Boolean).join(' · '))), x.side);
    return x;
  }
  return {
    el, count: () => rows.length,
    set(l) { for (const x of rows) { const o = l.find(y => y.id === x.id); if (o) { tick(x, true); x.typed = true; x.amt.value = plain(o.amount); } } changed(); }, // a payment that is being changed
    clear() { rows = []; el.hidden = true; },
    wait() { rows = []; el.hidden = false; el.replaceChildren(h('p', { class: 'soft' }, t('loading'))); },
    fail(e, again) { el.replaceChildren(h('p', { class: 'err' }, msg(e)), h('div', {}, btn(t('reload'), again))); },
    show(l, ...below) {
      rows = l.map(build);
      el.replaceChildren(...[h('div', { class: 'line' }, h('b', {}, t(words.title)), fill), ...rows.map(x => x.el), !rows.length && h('p', { class: 'warn' }, t(words.none)), ...below, meter].filter(Boolean)); changed();
    },
    spread() {
      let left = total() - sum(ticked(), x => x.typed ? money(x.amt.value) : 0);
      for (const x of ticked()) if (!x.typed) { const v = Math.max(0, Math.min(left, x.due)); x.amt.value = plain(v); left -= v; }
    },
    draw() { // returns what is still wrong, or nothing
      const all = total(), linked = sum(ticked(), x => money(x.amt.value)), free = all - linked, exact = all > 0 && !free, text = free < 0 ? t(words.over, rub(-free)) : t(words.unlinked, rub(free));
      for (const x of ticked()) { const rest = x.due - money(x.amt.value); say(x.after, rest < 0, rest < 0 ? t('toomuch', rub(x.due)) : rest ? t('after', rub(rest)) : t('full')); x.el.classList.toggle('bad', rest < 0); }
      fill.hidden = !rows.length || !all || !free; meter.hidden = !rows.length || !all;
      meter.replaceChildren(h('progress', { max: all || 1, value: Math.min(linked, all), 'aria-hidden': 'true' }), h('p', { class: exact ? 'ok' : 'warn' }, exact ? t('exact', rub(all)) : t('linked', rub(linked), rub(all)) + ' ' + text));
      return !rows.length ? t(words.none) : ticked().some(x => money(x.amt.value) > x.due) ? t(words.paid) : free ? text : '';
    },
    take() { // checked once more before saving
      const part = ticked().filter(x => !['', '0'].includes(x.amt.value.trim()));
      for (const x of part) { need(money(x.amt.value), 'e_amount', x.amt); need(money(x.amt.value) <= x.due, words.paid, x.amt); }
      const free = total() - sum(part, x => money(x.amt.value)); need(free >= 0, words.e_over, part[0]?.amt); need(!free, words.e_unlinked, part[0]?.amt || rows[0]?.on);
      return part.map(x => ({ ...x, amount: money(x.amt.value) }));
    },
  };
}
const ORDERS = { title: 'orders', none: 'noorders', name: 'orderno', amt: 'orderamt', unlinked: 'unlinked', over: 'over', paid: 'e_order_paid1', e_over: 'e_over_orders', e_unlinked: 'e_unlinked',
  about: x => [day(x.date), x.state, x.invoices.length ? t('invoiceno', x.invoices.join(', ')) : t('noinvoice'), x.due < x.sum && t('dueof', rub(x.sum))] };
const BILLS = { title: 'bills', none: 'nobills', name: 'billno', amt: 'billamt', unlinked: 'unlinkedb', over: 'overb', paid: 'e_bill_paid1', e_over: 'e_over_bills', e_unlinked: 'e_unlinked_bills',
  about: x => [day(x.date), x.order && t('purchaseno', x.order), x.due < x.sum && t('billof', rub(x.sum))] };
// USDT, rate and roubles: any two of the three boxes fill the third. The box that was worked out is marked, and stays the one that follows
// the others until somebody types in it. Then the rate follows the roubles, and the roubles follow the USDT and the rate.
function coinPick(amount, echo, last, on, changed) {
  const usdt = moneyInput({ id: 'usdt', class: 'big', oninput: () => typed('usdt') }), rate = h('input', { id: 'rate', class: 'big', inputmode: 'decimal', autocomplete: 'off', maxlength: 9, oninput: () => typed('rate') });
  const rateOf = () => { const s = rate.value.replace(/\s/g, '').replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? Number(Number(s).toFixed(4)) : 0; };
  const three = { usdt, rate, rub: amount }, hints = { usdt: h('span', { class: 'soft' }), rate: h('span', { class: 'soft' }) }; let auto = '';
  const filled = () => Object.keys(three).filter(x => three[x].value.trim()), missing = l => Object.keys(three).find(x => !l.includes(x));
  const valueOf = k => k === 'rate' ? rateOf() : money(three[k].value), set = (k, v) => { three[k].value = !v || !Number.isFinite(v) ? '' : k === 'rate' ? String(v) : plain(v); };
  function work() { const v = { usdt: valueOf('usdt'), rate: valueOf('rate'), rub: valueOf('rub') }; if (auto) set(auto, Object.keys(three).every(k => k === auto || v[k]) ? solve[auto](v) : 0); changed(); }
  function typed(k) {
    if (!on()) return;
    const full = filled();
    if (!three[k].value.trim()) { if (auto && k !== auto) { three[auto].value = ''; auto = ''; } return changed(); }
    if (k === auto || (!auto && full.length === 3)) auto = k === 'rub' ? 'rate' : 'rub';
    else if (!auto && full.length === 2) auto = missing(full);
    work();
  }
  for (const k in three) three[k].addEventListener('change', () => { if (on() && k === auto && !three[k].value.trim()) work(); });
  const fields = [field(t('usdtgot'), usdt, hints.usdt), field(t('rate'), rate, hints.rate)], ok = () => !!money(usdt.value) && goodRate(rateOf());
  return {
    fields, typed, ok, usdt: () => money(usdt.value), rate: rateOf, any: () => !!(usdt.value.trim() || rate.value.trim()), note: () => ok() ? usdtNote({ usdt: money(usdt.value), rate: rateOf() }) : '',
    load(u, r) { usdt.value = plain(u); rate.value = String(r); auto = ''; },
    enter() { const full = filled(); auto = full.length === 3 ? 'rub' : full.length === 2 ? missing(full) : ''; work(); },
    draw() {
      const coin = on(); fields.forEach(x => { x.hidden = !coin; }); for (const k in three) three[k].classList.toggle('auto', coin && k === auto);
      if (!coin) return;
      const r = rateOf(), bad = rate.value.trim() && !goodRate(r), odd = r && last && Math.abs(r / last - 1) > 0.1; hints.usdt.textContent = auto === 'usdt' && usdt.value ? t('workedout') : '';
      say(hints.rate, bad || odd, bad ? t('e_rate') : odd ? t('oddrate', last) : auto === 'rate' && rate.value ? t('workedout') : last ? t('lastrate', last) : '');
      if (auto === 'rub' && money(amount.value)) say(echo, false, t('workedout'));
    },
    check() { need(money(usdt.value), 'e_usdt', usdt); need(goodRate(rateOf()), 'e_rate', rate); },
  };
}
// The last look before saving, with a warning if the same payment may already exist. What is shown is exactly what is sent.
// An edit also shows what is different, old and new.
async function confirmSave({ body, query, rows, extra, final, go, diff }) {
  const d = diff?.filter(([, was, is]) => was !== is); if (diff) need(d.length, 'e_nochange');
  let same = null; try { same = await api('similar?' + new URLSearchParams(query)); } catch { /* said below */ }
  const sure = h('input', { type: 'checkbox', id: 'notsame' });
  pop(t(diff ? 'reviewedit' : 'review'), h('p', { class: 'total' }, rub(body.amount)), diff ? h('dl', {}, d.map(([k, was, is]) => row(t(k), h('div', { class: 'was' }, was || '–'), h('b', {}, is || '–')))) : h('dl', {}, rows), extra, same === null && h('p', { class: 'warn pad' }, t('nocheck')),
    form([same?.length > 0 && h('div', { class: 'alert' }, h('b', {}, t(query.out ? 'sameout' : 'same')), h('p', {}, same.map(x => (x.name ? '№ ' + x.name + ', ' : '') + day(x.date)).join('; ')), h('label', { class: 'check', for: 'notsame' }, sure, h('span', {}, t('notsame')))),
      h('p', { class: 'soft' }, t(me.practice ? 'practicenote' : final))], async () => { need(!same?.length || sure.checked, 'e_same', sure); await go(); }, t(diff ? 'confirmedit' : 'confirm'), t('back')));
}

// The customer, searched live in MoySklad; choosing one shows the unpaid sales orders, oldest first.
function customerPick(label, link, changed, old) {
  let agent = null, ready = false, timer, seq = 0; const el = h('div', {}), list = h('div', { class: 'pick', hidden: true });
  const search = h('input', { type: 'search', id: 'agent', autocomplete: 'off', placeholder: t('find'),
    oninput: () => { clearTimeout(timer); seq++; timer = setTimeout(look, 300); }, onfocus: () => { if (!list.childElementCount) look(); },
    onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); } });
  async function look() {
    const my = ++seq; list.hidden = false; list.replaceChildren(h('p', { class: 'soft' }, t('loading')));
    try {
      const r = await api('agents?q=' + encodeURIComponent(search.value.trim())); if (my !== seq || agent) return;
      list.replaceChildren(...[r.offline && h('p', { class: 'warn' }, t('offline')), ...r.agents.map(a => btn(a.name, () => choose(a))), !r.agents.length && h('p', { class: 'soft' }, t('nofound'))].filter(Boolean));
    } catch (e) { if (my === seq) list.replaceChildren(h('p', { class: 'err' }, msg(e))); }
  }
  function draw() {
    if (agent) return el.replaceChildren(h('label', {}, label), h('div', { class: 'chosen' }, agent.name, btn(t('change'), () => { agent = null; list.replaceChildren(); search.value = ''; link.clear(); draw(); changed(); search.focus(); }, 'plain')));
    list.hidden = true; el.replaceChildren(field(label, search), list);
  }
  async function choose(a) {
    agent = a; seq++; ready = false; draw(); link.wait(); changed();
    try {
      const r = await api('orders?' + new URLSearchParams({ agent: a.id, ...(old && { edit: old.id }) })); if (agent !== a) return;
      ready = true; link.show(r.orders, r.hidden && h('p', { class: 'soft' }, t('hidden', r.hidden))); if (old && a.id === old.agentId) link.set(old.orders);
    } catch (e) { if (agent === a) link.fail(e, () => choose(a)); }
  }
  draw(); if (old) choose({ id: old.agentId, name: old.agent });
  return { el, agent: () => agent, missing: () => !agent ? t('n_agent') : !ready ? t('loading') : '', check() { need(agent, 'e_agent', search); need(ready, 'e_loading'); return agent; } };
}
const paidRows = part => row(t('goesto'), part.map(x => h('div', { class: 'line' }, h('span', {}, x.invoices.length ? t('invoiceno', x.invoices.join(', ')) : t('orderno', x.name)), h('span', { class: 'num' }, rub(x.amount)))));

// The same form enters a payment and, with `old`, changes one that was saved before.
const sumOf = l => l.map(o => '№ ' + o.name + ': ' + rub(o.amount)).join(', '), diffOf = (old, body, extra, part) => [['amount', rub(old.amount), rub(body.amount)], ['odate', day(old.date), day(body.date)], ...extra, ['office', old.office || '', body.officeName || ''], ['goesto', sumOf(old.orders), sumOf(part)], ['notes', old.note, body.note.trim()]];
const edited = async r => { dlg.close(); toast(r.ms.status === 'sent' ? t('savededit', r.ms.name) : saveText(r.ms)); editing = null; location.hash = backTo; };
async function viewNew(root, old) {
  const [parties, off, cards] = await Promise.all([api('parties'), api('offices'), api('cards')]), id = uuid();
  const { el: officeBox, get: office } = officePick(off, old ? old.officeId : undefined), link = linkBox(() => money(amount.value), () => refresh(), ORDERS);
  let hands = [], who = null;
  const refresh = () => { link.spread(); calc(); };
  const amount = moneyInput({ id: 'amount', class: 'big', oninput: () => { coins.typed('rub'); refresh(); } }), echo = h('span', { class: 'soft', role: 'status' });
  const [date, late] = datePick(old?.date), note = h('input', { id: 'note', maxlength: 500 });
  // A card payment starts with a ready note. It is replaced on switching only if nobody has changed it.
  let preset = '';
  const how = () => method.querySelector('input:checked').value;
  const autoNote = () => how() === 'card' ? CARD_NOTE : how() === 'card3' && (account() || bank()) ? cardNote({ account: account(), bank: bank(), provider: provider() }) : how() === 'usdt' ? coins.note() : '';
  function prefill() { const text = autoNote(); if (note.value.trim() === preset) note.value = text; preset = text; calc(); }
  const renote = btn(t('autonote'), () => { note.value = preset; calc(); }, 'plain tiny');

  const coins = coinPick(amount, echo, cards.rate, () => how() === 'usdt', () => { link.spread(); prefill(); });
  const holdBox = h('fieldset', { class: 'seg', hidden: true }, h('legend', {}, t('whohas')), HOLDERS.map(x => h('label', {}, h('input', { type: 'radio', name: 'holder', value: x, onchange: calc }), h('span', {}, x))));
  const holder = () => holdBox.querySelector('input:checked')?.value;

  // A third-party card: whose it is, its phone or card number, and the bank.
  const otherName = h('input', { id: 'provname', maxlength: 80, placeholder: t('name'), 'aria-label': t('name'), hidden: true, oninput: () => prefill() });
  const provBox = h('fieldset', { class: 'seg many' }, h('legend', {}, t('provider')), [...cards.providers, '+'].map(p => h('label', {}, h('input', { type: 'radio', name: 'provider', value: p, onchange: () => { otherName.hidden = p !== '+'; if (p === '+') otherName.focus(); prefill(); } }), h('span', {}, p === '+' ? t('other') : p))));
  const provider = () => { const v = provBox.querySelector('input:checked')?.value; return v === '+' ? otherName.value.trim() : v || ''; };
  const number = h('input', { id: 'account', inputmode: 'tel', autocomplete: 'off', maxlength: 60, placeholder: '+7 900 000-00-00', oninput: () => prefill(), onblur: () => { numberHint(); if (account()) number.value = account().replace('card ', ''); } });
  const account = () => readAccount(number.value), hint = h('span', { class: 'soft' }, t('accounthint'));
  function numberHint() { const bad = number.value.trim() && !account(); say(hint, bad, bad ? t('e_account') : t('accounthint')); }
  const bankSel = h('select', { id: 'bank', onchange: () => { otherBank.hidden = bankSel.value !== '+'; if (!otherBank.hidden) otherBank.focus(); prefill(); } }, h('option', { value: '' }, t('choose')), BANKS.map(x => h('option', { value: x }, x)), h('option', { value: '+' }, t('otherbank')));
  const otherBank = h('input', { id: 'bankname', maxlength: 60, placeholder: t('bankname'), 'aria-label': t('bankname'), hidden: true, oninput: () => prefill() }), bank = () => bankSel.value === '+' ? otherBank.value.trim() : bankSel.value;
  function reuse(c) {
    provBox.querySelectorAll('input').forEach(e => { e.checked = e.value === c.provider; }); otherName.hidden = true; number.value = c.account.replace('card ', '');
    const known = BANKS.includes(c.bank); bankSel.value = known ? c.bank : '+'; otherBank.hidden = known; otherBank.value = known ? '' : c.bank; numberHint(); prefill();
  }
  const cardBox = h('div', { class: 'box', hidden: true },
    cards.recent.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': t('recent') }, h('span', { class: 'soft' }, t('recent')), cards.recent.map(c => btn([c.provider, c.account.replace('card ', ''), c.bank].join(' · '), () => reuse(c), 'chip'))),
    provBox, otherName, h('div', { class: 'two' }, field(t('account'), number, hint), h('div', { class: 'stack' }, field(t('bank'), bankSel), otherBank)));

  const proof = proofPick(root, () => calc(), () => ['card3', 'usdt'].includes(how()));
  const method = h('fieldset', { class: 'seg many' }, h('legend', {}, t('method')), ['cash', 'card', 'card3', 'usdt'].map(m =>
    h('label', {}, h('input', { type: 'radio', name: 'method', value: m, checked: m === 'cash', onchange: () => { if (m === 'usdt') coins.enter(); prefill(); } }), h('span', {}, t(m)))));

  const next = h('p', { role: 'status', class: 'next' });

  // Who has the cash now.
  const handRows = h('div', { class: 'rows' }), keep = h('p', { role: 'status' });
  function addHand() {
    const left = money(amount.value) - sum(hands, x => money(x.amt.value)), p = partyPick(parties);
    const x = { id: uuid(), p, amt: moneyInput({ value: plain(Math.max(0, left)), oninput: calc }) };
    const el = h('div', { class: 'hand' }, field(t('who'), p.sel), field(t('amount'), x.amt), p.extra, btn(t('remove'), () => { hands = hands.filter(y => y !== x); el.remove(); calc(); }, 'plain'));
    hands.push(x); handRows.append(el); calc(); p.sel.focus();
  }
  function calc() {
    if (!who) return; // the form is still being filled in
    const total = money(amount.value), unlinked = link.draw(), kept = total - sum(hands, x => money(x.amt.value));
    say(echo, amount.value.trim() && !total, !total && amount.value.trim() ? t('e_amount') : '');
    const lent = how() === 'card3', coin = how() === 'usdt'; cardBox.hidden = !lent; proof.el.hidden = !lent && !coin; handBox.hidden = coin || lent || !!old; holdBox.hidden = !coin; topRow.classList.toggle('coin', coin);
    coins.draw(); renote.hidden = !preset || note.value.trim() === preset;
    say(keep, kept < 0, kept < 0 ? t('overhand', rub(-kept)) : t('kept', rub(kept)));
    // The bottom bar always says what is still missing.
    const todo = coin && !(total && coins.ok()) ? t('n_usdt') : !total ? t('n_amount') : lent && !provider() ? t('e_provider') : lent && !account() ? t('n_account') : lent && !bank() ? t('e_bank') : who.missing() ? who.missing() : coin && !holder() ? t('e_holder') : unlinked ? unlinked : !coin && !lent && kept < 0 ? t('overhand', rub(-kept)) : '';
    next.textContent = todo || t('n_ready', rub(total), who.agent().name); next.className = 'next ' + (todo ? 'soft' : 'ok');
    root.dirty = !!(amount.value.trim() || who.agent() || proof.count() || coins.any() || number.value.trim() || note.value.trim() !== preset);
  }

  async function review() {
    const total = money(amount.value), coin = how() === 'usdt', given = ['cash', 'card'].includes(how()) ? hands : [];
    if (coin) coins.check();
    need(total, 'e_amount', amount); need(date.value, 'e_date', date);
    const lent = how() === 'card3';
    if (lent) { need(provider(), 'e_provider', otherName.hidden ? provBox.querySelector('input') : otherName); need(account(), 'e_account', number); need(bank(), 'e_bank', otherBank.hidden ? bankSel : otherBank); }
    if (coin) need(holder(), 'e_holder', holdBox.querySelector('input'));
    const agent = who.check(); need(office() || !off.offices.length, 'e_office', officeBox.querySelector('input'));
    const part = link.take();
    for (const x of given) { need(x.p.ok(), 'e_party', x.p.sel); need(money(x.amt.value), 'e_amount', x.amt); }
    const kept = total - sum(given, x => money(x.amt.value)); need(kept >= 0, 'e_over_payment', given[0]?.amt);
    const body = { id, date: date.value, method: how(), amount: total, agent: agent.id, office: office()?.id, note: note.value, ...(lent && { provider: provider(), account: number.value, bank: bank() }), ...(coin && { usdt: coins.usdt(), rate: coins.rate(), holder: holder() }), ...((lent || coin) && { files: proof.ids() }), orders: part.map(x => ({ id: x.id, amount: x.amount })), ...(old && { edit: id, v: old.v }), handovers: given.map(x => ({ id: x.id, amount: money(x.amt.value), ...x.p.get() })) };
    const of = p => p.method === 'card3' ? [p.account, p.bank, p.provider].join(', ') : p.method === 'usdt' ? usd(p.usdt) + ' × ' + p.rate + ', ' + p.holder : '';
    const diff = old && [['from', old.agent, agent.name], ...diffOf(old, { ...body, officeName: office()?.name }, [['method', t(old.method), t(body.method)], ['details', of(old), of({ ...body, account: account(), provider: provider() })], ['proofs', '', proof.count() ? '+' + proof.count() : '']], part)];
    await confirmSave({ body, diff, query: { agent: agent.id, amount: total, date: date.value, ...(old && { edit: old.id }) }, final: old ? 'finaledit' : 'final', rows: [
      row(t('from'), h('b', {}, agent.name)), row(t('method'), t(body.method)), lent && row(t('sentto'), h('b', {}, account().replace('card ', '')), ' · ' + bank() + ' · ' + provider()), coin && row('USDT', h('b', {}, usd(body.usdt)), ' × ' + body.rate + ' ₽'), coin && row(t('whohas'), body.holder),
      paidRows(part),
      !coin && !lent && row(t('where'), given.map(x => h('div', { class: 'line' }, h('span', {}, x.p.label()), h('span', { class: 'num' }, rub(money(x.amt.value))))), kept > 0 && h('div', { class: 'line' }, h('span', {}, t('withme')), h('span', { class: 'num' }, rub(kept)))),
      row(t('date'), day(date.value), date.value !== today() && h('span', { class: 'warn' }, ' · ' + t('nottoday'))), office() && row(t('office'), office().name), note.value.trim() && row(t('notes'), note.value.trim()), (lent || coin) && proof.row()],
    go: async () => {
      if (lent || coin) await proof.send();
      const r = await api(old ? `payments/${old.id}/edit` : 'payments', body); root.dirty = false; if (old) return edited(r); dlg.close(); toast(saveText(r.ms)); location.hash = 'payments';
    } });
  }

  const topRow = h('div', { class: 'two top2' }, coins.fields, field(t('amount'), amount, echo), field(t('date'), date, late));
  const handBox = h('div', { class: 'box' }, h('div', { class: 'line' }, h('div', {}, h('b', {}, t('where')), keep), btn(t('addhand'), addHand)), handRows);
  note.addEventListener('input', calc);
  if (old) {
    method.querySelector(`[value=${old.method}]`).checked = true; amount.value = plain(old.amount);
    if (old.method === 'usdt') { coins.load(old.usdt, old.rate); holdBox.querySelectorAll('input').forEach(e => { e.checked = e.value === old.holder; }); }
    if (old.method === 'card3') reuse(old);
    note.value = old.note; preset = autoNote();
  }
  who = customerPick(t('from'), link, () => who && calc(), old); calc();
  root.append(h('h1', {}, t(old ? 'editpay' : 'new')), form([method, topRow, cardBox, holdBox, who.el, link.el, handBox, proof.el,
    h('div', { class: 'two' }, off.offices.length > 0 && officeBox, h('div', { class: 'stack' }, field(t('note'), note), renote))], review, t('reviewbtn'), false, next));
}

// ---- money paid to a counterparty, against our unpaid supplier invoices ----
async function viewPayouts(root, old) {
  const [{ agents }, off, bal, cards] = await Promise.all([api('creditors'), api('offices'), api('balances'), api('cards')]), id = uuid();
  let agent = null, ready = false, preset = '';
  if (old && !agents.some(a => a.id === old.agentId)) agents.push({ id: old.agentId, name: old.agent, due: 0 });
  const { el: officeBox, get: office } = officePick(off, old ? old.officeId : undefined), [date, late] = datePick(old?.date), note = h('input', { id: 'note', maxlength: 500, oninput: () => calc() }), proof = proofPick(root, () => calc());
  const refresh = () => { link.spread(); calc(); }, amount = moneyInput({ id: 'amount', class: 'big', oninput: () => { coins.typed('rub'); refresh(); } }), echo = h('span', { class: 'soft', role: 'status' }), total = () => money(amount.value), link = linkBox(total, refresh, BILLS);
  const source = h('fieldset', { class: 'seg' }, h('legend', {}, t('paidfrom')), ['cash', 'card', 'usdt'].map(m => h('label', {}, h('input', { type: 'radio', name: 'source', value: m, onchange: () => { if (m === 'usdt') coins.enter(); prefill(); } }), h('span', {}, m === 'usdt' ? WALLET : t(m)))));
  const from = () => source.querySelector('input:checked')?.value, short = h('p', { class: 'warn', role: 'status', hidden: true });
  const coins = coinPick(amount, echo, cards.rate, () => from() === 'usdt', () => { link.spread(); prefill(); }), wallet = bal.usdt.find(x => x.name === WALLET)?.held ?? 0;
  function prefill() { const text = from() === 'card' ? CARD_OUT : from() === 'usdt' ? coins.note() : ''; if (note.value.trim() === preset) note.value = text; preset = text; calc(); } // a note that was changed by hand stays

  const who = h('div', {}), next = h('p', { role: 'status', class: 'next' }), list = h('div', { class: 'pick' }), search = h('input', { type: 'search', id: 'agent', autocomplete: 'off', placeholder: t('findowed'), oninput: () => drawList(), onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); } });
  function drawList() {
    const q = search.value.trim().toLowerCase(), l = agents.filter(a => a.name.toLowerCase().includes(q));
    list.replaceChildren(...l.map(a => h('button', { type: 'button', class: 'owed', onclick: () => choose(a) }, h('span', {}, a.name), h('span', { class: 'num' }, t('weowe', rub(a.due))))), ...(l.length ? [] : [h('p', { class: 'soft' }, t(agents.length ? 'noowed' : 'nodebts'))]));
  }
  function drawWho() {
    if (agent) return who.replaceChildren(h('label', {}, t('payto')), h('div', { class: 'chosen' }, agent.name, btn(t('change'), () => { agent = null; search.value = ''; link.clear(); drawWho(); calc(); search.focus(); }, 'plain')));
    who.replaceChildren(field(t('payto'), search), list); drawList();
  }
  async function choose(a) {
    agent = a; ready = false; drawWho(); link.wait(); calc();
    try {
      const r = await api('bills?' + new URLSearchParams({ agent: a.id, ...(old && { edit: old.id }) })), all = sum(r.bills, x => x.due); if (agent !== a) return;
      ready = true; link.show(r.bills, r.hidden && h('p', { class: 'soft' }, t('hiddenb', r.hidden)), r.balance !== null && r.balance < all && h('p', { class: 'warn' }, t('lessowed', rub(all), rub(Math.max(0, r.balance))))); if (old && a.id === old.agentId) link.set(old.orders);
    } catch (e) { if (agent === a) link.fail(e, () => choose(a)); }
  }
  function calc() {
    const sums = total(), unlinked = link.draw(), coin = from() === 'usdt', back = old && old.method === from() ? (coin ? old.usdt : old.amount) : 0, held = coin ? wallet + back : from() && bal.purses.find(x => x.method === from()).held + back;
    say(echo, true, amount.value.trim() && !sums ? t('e_amount') : ''); coins.draw(); topRow.classList.toggle('coin', coin);
    short.hidden = !sums || held === undefined || held >= (coin ? coins.usdt() : sums); if (!short.hidden) short.textContent = t('short_' + from(), coin ? usd(held) : rub(held));
    const todo = coin && !(sums && coins.ok()) ? t('n_usdt') : !sums ? t('n_amount') : !from() ? t('e_source') : !agent ? t('n_payto') : !ready ? t('loading') : unlinked;
    next.textContent = todo || t('n_readyout', rub(sums), agent.name); next.className = 'next ' + (todo ? 'soft' : 'ok');
    root.dirty = !!(amount.value.trim() || agent || proof.count() || coins.any() || note.value.trim() !== preset);
  }
  async function review() {
    const coin = from() === 'usdt'; if (coin) coins.check(); need(total(), 'e_amount', amount); need(date.value, 'e_date', date); need(from(), 'e_source', source.querySelector('input')); need(agent, 'e_creditor', search); need(ready, 'e_loading'); need(office() || !off.offices.length, 'e_office', officeBox.querySelector('input'));
    const part = link.take(), body = { id, date: date.value, method: from(), amount: total(), agent: agent.id, office: office()?.id, note: note.value, ...(coin && { usdt: coins.usdt(), rate: coins.rate() }), files: proof.ids(), bills: part.map(x => ({ id: x.id, amount: x.amount })), ...(old && { edit: id, v: old.v }) };
    const src = p => p.method === 'usdt' ? WALLET + ', ' + usd(p.usdt) + ' × ' + p.rate : t(p.method), diff = old && [['payto', old.agent, agent.name], ...diffOf(old, { ...body, officeName: office()?.name }, [['paidfrom', src(old), src(body)], ['proofs', '', proof.count() ? '+' + proof.count() : '']], part)];
    await confirmSave({ body, diff, query: { agent: agent.id, amount: body.amount, date: body.date, out: 1, ...(old && { edit: old.id }) }, final: old ? 'finaledit' : 'finalout', extra: !short.hidden && h('p', { class: 'warn pad' }, short.textContent), rows: [
      row(t('payto'), h('b', {}, agent.name)), row(t('paidfrom'), coin ? WALLET : t(body.method)), coin && row('USDT', h('b', {}, usd(body.usdt)), ' × ' + body.rate + ' ₽'), row(t('goesto'), part.map(x => h('div', { class: 'line' }, h('span', {}, t('billno', x.name)), h('span', { class: 'num' }, rub(x.amount))))),
      row(t('odate'), day(date.value), date.value !== today() && h('span', { class: 'warn' }, ' · ' + t('nottoday'))), office() && row(t('office'), office().name), note.value.trim() && row(t('notes'), note.value.trim()), proof.row()],
    go: async () => { await proof.send(); const r = await api(old ? `payments/${old.id}/edit` : 'payouts', body); root.dirty = false; if (old) return edited(r); dlg.close(); toast(saveText(r.ms, true)); location.hash = 'payments'; } });
  }
  const topRow = h('div', { class: 'two top2' }, coins.fields, field(t('amount'), amount, echo), field(t('odate'), date, late));
  if (old) { source.querySelector(`[value=${old.method}]`).checked = true; amount.value = plain(old.amount); if (old.method === 'usdt') coins.load(old.usdt, old.rate); note.value = old.note; preset = from() === 'card' ? CARD_OUT : from() === 'usdt' ? coins.note() : ''; choose({ id: old.agentId, name: old.agent }); } else drawWho();
  calc();
  root.append(h('h1', {}, t(old ? 'editout' : 'payouts')), form([source, topRow, short, who, link.el, proof.el,
    h('div', { class: 'two' }, off.offices.length > 0 && officeBox, field(t('note'), note))], review, t('reviewbtn'), false, next));
}

// ---- adjustments: a discount or a rebate settles orders although no money came in ----
async function viewAdjusts(root, old) {
  const off = await api('offices'), id = uuid(), { el: officeBox, get: office } = officePick(off, old ? old.officeId : undefined), [date, late] = datePick(old?.date), total = () => money(amount.value); let who = null;
  const amount = moneyInput({ id: 'amount', class: 'big', value: old ? plain(old.amount) : '', oninput: () => refresh() }), echo = h('span', { class: 'warn', role: 'status' }), reason = h('textarea', { id: 'note', maxlength: 500, rows: 2, placeholder: t('reasonhint'), value: old?.note, oninput: () => calc() });
  const refresh = () => { link.spread(); calc(); }, link = linkBox(total, refresh, ORDERS), next = h('p', { role: 'status', class: 'next' }), why = () => reason.value.trim();
  function calc() {
    const sums = total(), unlinked = link.draw(), todo = !sums ? t('n_amount') : who.missing() || unlinked || (why().length < 3 ? t('n_reason') : '');
    echo.textContent = amount.value.trim() && !sums ? t('e_amount') : ''; next.textContent = todo || t('n_readyadj', rub(sums), who.agent().name); next.className = 'next ' + (todo ? 'soft' : 'ok');
    root.dirty = !!(amount.value.trim() || who.agent() || why());
  }
  async function review() {
    need(total(), 'e_amount', amount); need(date.value, 'e_date', date); const agent = who.check(), part = link.take(); need(why().length >= 3, 'e_reason', reason); need(office() || !off.offices.length, 'e_office', officeBox.querySelector('input'));
    const body = { id, date: date.value, method: 'adjust', amount: total(), agent: agent.id, office: office()?.id, note: why(), orders: part.map(x => ({ id: x.id, amount: x.amount })), handovers: [], ...(old && { edit: id, v: old.v }) };
    await confirmSave({ body, diff: old && [['customer', old.agent, agent.name], ...diffOf(old, { ...body, officeName: office()?.name }, [], part)], query: { agent: agent.id, amount: body.amount, date: body.date, ...(old && { edit: old.id }) }, final: old ? 'finaledit' : 'finaladj', extra: false, rows: [
      row(t('customer'), h('b', {}, agent.name)), row(t('adjtype'), t('adjnomoney')), paidRows(part), row(t('reason'), why()), row(t('odate'), day(date.value), date.value !== today() && h('span', { class: 'warn' }, ' · ' + t('nottoday'))), office() && row(t('office'), office().name)],
    go: async () => { const r = await api(old ? `payments/${old.id}/edit` : 'payments', body); root.dirty = false; if (old) return edited(r); dlg.close(); toast(r.ms.status === 'sent' ? t('savedadj', r.ms.name || '') : saveText(r.ms)); route(); } });
  }
  who = customerPick(t('customer'), link, () => who && calc(), old); calc();
  const fields = form([h('div', { class: 'two top2' }, field(t('amount'), amount, echo), field(t('odate'), date, late)), who.el, link.el, field(t('reasonreq'), reason), off.offices.length > 0 && officeBox], review, t('reviewbtn'), false, next);
  if (old) return root.append(h('h1', {}, t('editadj')), fields);
  let month = ''; const l = payList(() => ({ kind: 'adjust', month }), r => t('adjtotal', r.total, rub(r.amount)));
  root.append(h('h1', {}, t('adjusts')), h('p', { class: 'soft pad' }, t('adjwhat')), fields,
    h('h2', {}, t('adjlist')), h('div', { class: 'bar' }, field(t('month'), h('input', { type: 'month', placeholder: '2026-12', oninput: e => { month = e.target.value; l.again(); } }))), l.count, l.box);
  await l.load();
}

// ---- expenses: kept only in this app, to know what is left in cash and on the card ----
async function viewExpenses(root) {
  const bal = await api('balances'), id = uuid(), [date, late] = datePick(), total = () => money(amount.value);
  const amount = moneyInput({ id: 'amount', class: 'big', oninput: () => calc() }), echo = h('span', { class: 'warn', role: 'status' }), what = h('input', { id: 'what', required: true, maxlength: 200, autocomplete: 'off', oninput: () => calc() }), short = h('p', { class: 'warn', role: 'status', hidden: true }), next = h('p', { role: 'status', class: 'next' });
  const source = h('fieldset', { class: 'seg' }, h('legend', {}, t('paidfrom')), ['cash', 'card'].map(m => h('label', {}, h('input', { type: 'radio', name: 'source', value: m, onchange: () => calc() }), h('span', {}, t(m))))), from = () => source.querySelector('input:checked')?.value;
  function calc() {
    const sums = total(), held = bal.purses.find(x => x.method === from())?.held, text = what.value.trim(), todo = !sums ? t('n_amount') : !from() ? t('e_source') : text.length < 2 ? t('n_what') : '';
    echo.textContent = amount.value.trim() && !sums ? t('e_amount') : ''; short.hidden = !sums || held === undefined || held >= sums; if (!short.hidden) short.textContent = t('short_' + from(), rub(held));
    next.textContent = todo || t('n_readyexp', rub(sums), t(from())); next.className = 'next ' + (todo ? 'soft' : 'ok'); root.dirty = !!(amount.value.trim() || text);
  }
  async function save() {
    need(total(), 'e_amount', amount); need(date.value, 'e_date', date); need(from(), 'e_source', source.querySelector('input')); need(what.value.trim().length >= 2, 'e_what', what);
    await api('expenses', { id, amount: total(), date: date.value, method: from(), what: what.value }); root.dirty = false; toast(t('savedexp')); route();
  }
  let month = '', limit = 50, seq = 0; const list = h('div', { class: 'list' }), count = h('p', {}), more = btn(t('more'), () => { limit += 50; load().catch(e => toast(msg(e))); });
  async function load() {
    const my = ++seq, r = await api('expenses?' + new URLSearchParams({ month, limit })); if (my !== seq) return;
    count.textContent = t('exptotal', rub(r.cash + r.card), rub(r.cash), rub(r.card)); more.hidden = r.total <= r.expenses.length || limit >= 500;
    list.replaceChildren(...(r.total ? r.expenses.map(x => h('div', {}, h('span', { class: 'fname' }, h('b', {}, x.what), h('span', { class: 'soft' }, ' · ' + day(x.date) + ' · ' + t(x.method))), h('b', { class: 'num' }, rub(x.amount)),
      btn(t('edit'), () => expForm(x, route), 'plain tiny'), btn(t('remove'), () => pop(t('sureexp', x.what, rub(x.amount)), form([], async () => { await api(`expenses/${x.id}/remove`, {}); dlg.close(); bal.purses.find(p => p.method === x.method).held += x.amount; calc(); await load(); }, t('yes'), true)), 'plain tiny'))) : [h('p', { class: 'soft' }, t('none'))]));
  }
  calc();
  root.append(h('h1', {}, t('expenses')), form([source, h('div', { class: 'two top2' }, field(t('amount'), amount, echo), field(t('odate'), date, late)), short, field(t('what'), what)], save, t('saveexp'), false, next),
    h('h2', {}, t('explist')), h('div', { class: 'bar' }, field(t('month'), h('input', { type: 'month', placeholder: '2026-12', oninput: e => { month = e.target.value; load().catch(x => toast(msg(x))); } }))), count, list, more);
  await load();
}

function expForm(x, done) {
  const amt = moneyInput({ value: plain(x.amount) }), date = h('input', { type: 'date', value: x.date, max: today() }), what = h('input', { value: x.what, maxlength: 200 }), src = h('fieldset', { class: 'seg' }, h('legend', {}, t('paidfrom')), ['cash', 'card'].map(m => h('label', {}, h('input', { type: 'radio', name: 'xsource', value: m, checked: m === x.method }), h('span', {}, t(m)))));
  pop(t('editexp'), form([src, field(t('amount'), amt), field(t('odate'), date), field(t('what'), what)], async () => { need(money(amt.value), 'e_amount', amt); await api(`expenses/${x.id}/edit`, { v: x.v, method: src.querySelector('input:checked').value, amount: money(amt.value), date: date.value, what: what.value }); dlg.close(); toast(t('changedok')); done(); }, t('saveo'), true));
}

// ---- payments ----
function card(p) {
  const kept = !['cash', 'card'].includes(p.method) || p.out ? 0 : p.amount - sum(p.handovers, x => x.amount), s = p.ms.status;
  return h('article', { class: 'card' + (p.cancelled ? ' off' : '') },
    h('div', { class: 'line' }, h('b', {}, p.agent), h('b', { class: 'num' }, (p.out ? '−' : '') + rub(p.amount))),
    h('p', { class: 'soft' }, [p.out && t('paidout'), day(p.date), p.v > 0 && t('c_edited'), p.out && p.holder || t(p.method), p.account && [p.account.replace('card ', ''), p.bank, p.provider].join(', '), p.usdt && usd(p.usdt) + ' × ' + p.rate + ' ₽', !p.out && p.holder && t('usdtwith', p.holder), p.office, ...(p.out ? p.orders.map(o => t('billno', o.name) + ' (' + rub(o.amount) + ')') : s === 'sent' && p.links.length ? p.links.map(l => t(l.type === 'invoiceout' ? 'invoiceno' : 'orderno', l.name) + ' (' + rub(l.amount) + ')') : p.orders.map(o => t('orderno', o.name) + ' (' + rub(o.amount) + ')')), p.note].filter(Boolean).join(' · ')),
    p.ms.gone ? h('p', { class: 'err' }, t('gone_' + p.ms.gone, p.ms.name || '', day(p.ms.goneAt))) : h('p', { class: s === 'sent' ? 'ok' : s === 'error' ? 'err' : 'soft' }, t('s_' + s) + (p.ms.name ? ' № ' + p.ms.name : '') + (p.ms.error && s === 'error' ? ': ' + p.ms.error : '')),
    p.files.length > 0 && h('p', { class: 'files' }, p.files.map(f => h('span', {}, h('a', { href: '/api/files/' + f.id, target: '_blank', rel: 'noopener' }, f.name), h('span', { class: f.status === 'error' ? 'warn' : 'soft' }, ' ' + t('f_' + f.status) + (f.error && f.status === 'error' ? ': ' + f.error : ''))))),
    !p.cancelled && p.handovers.map(x => h('div', { class: 'sub' }, h('div', { class: 'line' }, h('span', {}, x.party + ' · ', h('span', { class: 'soft' }, [day(x.date), x.note].filter(Boolean).join(' · '))), h('span', { class: 'num' }, rub(x.amount))), btn(t('edit'), () => handForm(p, 0, x), 'plain tiny'))),
    // Money that came to Alex: how much of it went on to somebody else.
    !p.out && ['cash', 'card'].includes(p.method) && h('p', { class: kept ? 'open' : 'ok' }, !kept ? t('handall') : kept < p.amount ? t('handpart', rub(p.amount - kept), rub(kept)) : t('handnone', rub(kept))),
    h('div', { class: 'acts' }, !p.cancelled && kept > 0 && btn(t('handover'), () => handForm(p, kept)), !p.ms.gone && ['sent', 'error', 'practice'].includes(s) && btn(t('edit'), () => openEdit(p)),
      (s === 'error' || p.files.some(f => f.status === 'error')) && btn(t('retry'), async e => { e.target.disabled = true; try { toast(saveText((await api(`payments/${p.id}/retry`, {})).ms, p.out)); } catch (x) { toast(msg(x)); } route(); }),
      p.ms.gone === 'deleted' && btn(t('dropgone'), () => pop(t('dropgone'), h('p', { class: 'total' }, rub(p.amount)), h('p', { class: 'pad' }, p.agent + ' · ' + day(p.date) + ' · № ' + p.ms.name), h('p', { class: 'pad' }, t('suregone')), form([], async () => { await api(`payments/${p.id}/remove`, {}); dlg.close(); toast(t('droppedgone')); await lookGone(); route(); }, t('yes'), true)), 'danger'),
      s === 'error' && !p.ms.made && btn(t('drop'), () => pop(t('suredrop'), form([], async () => { await api(`payments/${p.id}/remove`, {}); dlg.close(); route(); }, t('yes'), true)), 'plain danger')));
}
// Opens the form of a saved payment, to change it.
let editing = null, backTo = 'payments';
function openEdit(p) { editing = p; backTo = location.hash.slice(1) || 'payments'; location.hash = 'edit'; }
const viewEdit = root => { if (!editing) { location.replace('#' + backTo); return; } return (editing.out ? viewPayouts : editing.method === 'adjust' ? viewAdjusts : viewNew)(root, editing); };
// Hands over a part of a payment, or changes a handover `x` that was saved before.
async function handForm(p, kept, x, done = route) {
  let parties; try { parties = await api('parties'); } catch (e) { return toast(msg(e)); }
  const k = partyPick(parties.filter(y => !y.role || y.role === 'collector' || y.id === x?.party_id)), amt = moneyInput({ value: plain(x ? x.amount : kept) }), date = h('input', { type: 'date', value: x?.date || today(), max: today() }), note = h('input', { maxlength: 500, value: x?.note || '' }), id = uuid(); if (x) k.set(x.party_id);
  pop(t(x ? 'edithand' : 'handover'), form([field(t('who'), k.sel), k.extra, field(t('amount'), amt), field(t('odate'), date), field(t('note'), note)], async () => {
    need(k.ok(), 'e_party', k.sel); need(money(amt.value), 'e_amount', amt);
    await api(x ? `handovers/${x.id}/edit` : `payments/${p.id}/handovers`, { id, v: x?.v, amount: money(amt.value), date: date.value, note: note.value, ...k.get() }); dlg.close(); if (x) toast(t('changedok')); done();
  }, t('saveo'), true, x && btn(t('remove'), () => sure(t('surehand', x.party, rub(x.amount)), `handovers/${x.id}/remove`, done), 'plain danger')));
}
const sure = (text, path, done) => pop(text, form([], async () => { await api(path, {}); dlg.close(); toast(t('removedok')); done(); }, t('yes'), true));
const filter = { q: '', month: '', gone: '', hand: '' };
// A list of payments that keeps itself up to date while something is still on its way to MoySklad.
function payList(query, label) {
  const box = h('div', {}), count = h('p', { class: 'soft' }); let limit = 50, timer, seq = 0;
  async function load() {
    const my = ++seq, r = await api('payments?' + new URLSearchParams({ limit, ...query() })); if (my !== seq) return;
    count.textContent = label(r);
    box.replaceChildren(...r.payments.map(card), ...(r.total ? [] : [h('p', { class: 'soft' }, t('none'))]), ...(r.total > r.payments.length && limit < 500 ? [btn(t('more'), () => { limit += 50; again(); })] : []));
    if (r.payments.some(p => p.ms.status === 'queued' || p.ms.status === 'sent' && p.files.some(f => f.status === 'queued'))) setTimeout(() => { if (my === seq && box.isConnected && !dlg.open) load().catch(() => {}); }, 4000);
  }
  const again = () => { clearTimeout(timer); timer = setTimeout(() => load().catch(e => toast(msg(e))), 250); };
  return { box, count, load, again };
}
async function viewPayments(root) {
  const { box, count, load, again } = payList(() => filter, r => [t('count', r.total), t('b_received', rub(r.received)), t('b_handed', rub(r.handed)), t('b_open', rub(r.open))].join(' · '));
  const hands = h('fieldset', { class: 'seg pad' }, h('legend', {}, t('showing')), ['', 'open', 'done'].map(k => h('label', {}, h('input', { type: 'radio', name: 'hand', value: k, checked: filter.hand === k, onchange: () => { filter.hand = k; again(); } }), h('span', {}, t('hand_' + (k || 'all'))))));
  root.append(h('h1', {}, t(me.role === 'admin' ? 'hispay' : 'payments')), h('div', { class: 'bar' },
    h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), value: filter.q, oninput: e => { filter.q = e.target.value.trim(); again(); } }),
    field(t('month'), h('input', { type: 'month', value: filter.month, placeholder: '2026-12', oninput: e => { filter.month = e.target.value; again(); } }))), filter.gone && h('div', { class: 'line pad' }, h('b', {}, t('goneonly')), btn(t('showall'), () => { filter.gone = ''; route(); })), !filter.gone && hands, count, box);
  await load();
}

// ---- balances ----
async function viewBalances(root) {
  const b = await api('balances'), wallet = b.usdt.find(x => x.name === WALLET) || { held: 0, received: 0, paid: 0 };
  // Under each balance: how it was worked out, without the parts that are zero.
  const purse = (name, x, show) => h('div', {}, name, h('b', {}, show(x.held)), h('span', { class: 'soft' }, [t('b_received', show(x.received)), ...['handed', 'paid', 'spent'].filter(k => x[k]).map(k => t('b_' + k, show(x[k]))), x.fixed && t('b_fixed', (x.fixed > 0 ? '+' : '') + show(x.fixed))].filter(Boolean).join(', ')));
  root.append(h('h1', {}, t('balances')), h('div', { class: 'tot' }, b.purses.map(x => purse(t(x.method), x, rub)), purse(WALLET, wallet, usd)),
    ...(b.moves.length ? [h('h2', {}, t('fixedlist')), h('div', { class: 'list' }, b.moves.map(x => h('div', {}, h('span', { class: 'fname' }, h('b', {}, x.note || t('k_' + x.kind)), h('span', { class: 'soft' }, ' · ' + day(x.date) + ' · ' + (x.purse === 'usdt' ? WALLET : t(x.purse)))), h('b', { class: 'num' }, (x.amount > 0 ? '+' : '') + cash(x.amount, x.purse === 'usdt' ? 'USDT' : 'RUB')))))] : []));
}

async function takeFile(path, query) {
  let res; try { res = await fetch(`/api/${path}?` + new URLSearchParams({ ...query, lang })); } catch { throw new Err(t('e_net')); }
  if (!res.ok) throw new Err(t('e_' + (await res.json()).error));
  const url = URL.createObjectURL(await res.blob()), a = h('a', { href: url, download: /filename="([^"]+)"/.exec(res.headers.get('content-disposition'))[1] });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); toast(t('r_done', a.download));
}
// ---- reports: one Excel file with a sheet for everything that is ticked ----
async function viewReports(root) {
  const parties = await api('parties'), iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10), [y, m] = today().split('-').map(Number);
  const from = h('input', { type: 'date', id: 'from', oninput: () => calc() }), to = h('input', { type: 'date', id: 'to', oninput: () => calc() }), PERIODS = { month: [iso(y, m - 1, 1), today()], last: [iso(y, m - 2, 1), iso(y, m - 1, 0)], year: [iso(y, 0, 1), today()], all: ['', ''] };
  const quick = h('div', { class: 'chips', role: 'group', 'aria-label': t('period') }, Object.entries(PERIODS).map(([k, v]) => h('button', { type: 'button', class: 'chip', 'data-k': k, onclick: () => { [from.value, to.value] = v; calc(); } }, t('p_' + k))));
  const tickBox = (kind, value, text) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', name: kind, value, onchange: () => calc() }), h('span', {}, text));
  const group = (title, ...kids) => { const el = h('fieldset', { class: 'box ticks' }, h('legend', {}, title), kids); return el; };
  const groups = [group(t('r_in'), ['cash', 'card', 'card3', 'usdt'].map(k => tickBox('parts', k, t(k)))), group(t('r_hand'), parties.map(p => tickBox('people', p.id, p.name))), group(t('r_out'), tickBox('parts', 'out', t('payouts')), tickBox('parts', 'expenses', t('expenses')), tickBox('parts', 'adjust', t('adjusts')))];
  const boxes = () => groups.flatMap(g => [...g.querySelectorAll('input')]), picked = k => boxes().filter(x => x.checked && x.name === k).map(x => x.value), next = h('p', { role: 'status', class: 'next' });
  const every = btn('', () => { const on = !boxes().every(x => x.checked); boxes().forEach(x => { x.checked = on; }); calc(); }, 'plain');
  function calc() {
    const n = boxes().filter(x => x.checked).length, bad = from.value && to.value && from.value > to.value; every.textContent = t(n === boxes().length ? 'r_none' : 'r_every');
    quick.querySelectorAll('button').forEach(b => { const v = PERIODS[b.dataset.k]; b.setAttribute('aria-pressed', String(v[0] === from.value && v[1] === to.value)); });
    next.textContent = bad ? t('e_period') : n ? t('r_ready', n) : t('e_nothing'); next.className = 'next ' + (bad ? 'warn' : n ? 'ok' : 'soft');
  }
  async function download() {
    need(!from.value || !to.value || from.value <= to.value, 'e_period', to); need(boxes().some(x => x.checked), 'e_nothing');
    await takeFile('report', { from: from.value, to: to.value, parts: picked('parts'), people: picked('people') });
  }
  [from.value, to.value] = PERIODS.month; calc();
  root.append(h('h1', {}, t('reports')), form([h('div', { class: 'stack' }, quick, h('div', { class: 'two' }, field(t('r_from'), from), field(t('r_to'), to))), h('div', { class: 'line' }, h('b', {}, t('r_what')), every), h('div', { class: 'groups' }, groups)], download, t('r_get'), false, next));
}

// ---- warning about payments deleted or un-posted in MoySklad, on every screen ----
const goneBox = h('div', { class: 'gone', role: 'status', hidden: true }); let gone = { count: 0, amount: 0 };
function drawGone() {
  goneBox.hidden = !gone.count;
  goneBox.replaceChildren(...(gone.count ? [h('span', {}, h('b', {}, t('gonetitle', gone.count, rub(gone.amount))), gone.counted > 0 && ' ' + t('gonetext')), !(location.hash === '#payments' && filter.gone) && btn(t('goneshow'), () => { Object.assign(filter, { q: '', month: '', gone: '1', hand: '' }); if (location.hash === '#payments') route(); else location.hash = 'payments'; })].filter(Boolean) : []));
}
async function lookGone() {
  // Quiet when nobody is at the screen, so that the database can sleep.
  if (!me || document.hidden || Date.now() - touched > 6e5) return;
  let g; try { g = await api('gone'); } catch { return; }
  const changed = g.count !== gone.count || g.amount !== gone.amount; gone = g; if (!g.count) filter.gone = ''; drawGone();
  if (changed && location.hash === '#payments' && !dlg.open) route();
}
let touched = Date.now(); for (const k of ['pointerdown', 'keydown', 'pointermove', 'visibilitychange']) document.addEventListener(k, () => { const back = Date.now() - touched > 6e5; touched = Date.now(); if (back) lookGone(); }, { passive: true });
setInterval(lookGone, 60000); document.addEventListener('visibilitychange', lookGone);

// ---- frame ----
const langBtn = () => btn(lang === 'en' ? 'Русский' : 'English', () => { if (unsaved() && !confirm(t('leave'))) return; kept = {}; lang = lang === 'en' ? 'ru' : 'en'; try { localStorage.lang = lang; } catch {} route(); }, 'plain');
function viewLogin() {
  const l = h('input', { id: 'login', autocomplete: 'username', autocapitalize: 'none' }), p = h('input', { id: 'password', type: 'password', autocomplete: 'current-password' });
  app.dataset.v = '';
  app.replaceChildren(h('div', { class: 'login' }, h('h1', {}, t('app')), form([field(t('login'), l), field(t('password'), p)], async () => { await api('login', { login: l.value, password: p.value }); await boot(); }, t('signin')), langBtn()));
}
// Another person's dashboard, while the project is being built and no password is needed.
const whoAmI = () => me.people?.length > 1 ? h('select', { id: 'me', 'aria-label': t('dashboard'), onchange: async e => { if (unsaved() && !confirm(t('leave'))) { e.target.value = me.login; return; } document.cookie = 'as=' + e.target.value + '; path=/; SameSite=Strict'; kept = {}; gone = { count: 0, amount: 0 }; history.replaceState(null, '', '/'); await boot(); } }, me.people.map(x => h('option', { value: x, selected: x === me.login }, x[0].toUpperCase() + x.slice(1)))) : me.name;
const CASHIER = { new: viewNew, payouts: viewPayouts, adjusts: viewAdjusts, expenses: viewExpenses, payments: viewPayments, balances: viewBalances, reports: viewReports };
let turn = 0, kept = {}; // a form that was started stays as it was typed while other tabs are open
const unsaved = () => Object.values(kept).some(x => x.dirty);
addEventListener('beforeunload', e => { if (unsaved()) e.preventDefault(); });
async function route() {
  document.documentElement.lang = lang; document.title = t('app'); if (!me) return viewLogin();
  const VIEWS = me.role === 'admin' ? { ...ADMIN_VIEWS, payments: viewPayments } : CASHIER, raw = location.hash.slice(1), v = raw === 'edit' || Object.hasOwn(VIEWS, raw) ? raw : Object.keys(VIEWS)[0], my = ++turn, old = kept[v]?.dirty && kept[v], main = old || h('main', {});
  try { if (!old) { await (v === 'edit' ? viewEdit : VIEWS[v])(main); if (['new', 'payouts', 'adjusts', 'expenses', 'fixes'].includes(v) && my === turn) kept[v] = main; } } catch (e) { if (!me) return; main.append(h('p', { class: 'err' }, msg(e))); }
  if (my !== turn || !me) return;
  const y = app.dataset.v === v ? scrollY : 0; app.dataset.v = v;
  app.replaceChildren(...[me.practice && h('p', { class: 'prac' }, t('practice')),
    h('header', {}, h('div', { class: 'in' }, h('div', { class: 'top' }, h('b', {}, t('app')), h('div', {}, whoAmI(), langBtn(), !me.open && btn(t('signout'), async () => { try { if (unsaved() && !confirm(t('leave'))) return; await api('logout', {}); me = null; kept = {}; route(); } catch (e) { toast(msg(e)); } }, 'plain'))),
      h('nav', {}, Object.keys(VIEWS).map(x => h('a', { href: '#' + x, 'aria-current': x === (v === 'edit' ? backTo : v) ? 'page' : null }, t(me.role === 'admin' && x === 'payments' ? 'hispay' : x)))))), goneBox, main].filter(Boolean)); drawGone();
  const tab = $('nav [aria-current]'), bar = tab?.parentElement; if (bar) bar.scrollLeft = tab.offsetLeft - bar.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2; // on a phone the open tab is always in view
  scrollTo(0, y);
}
async function boot() {
  try { me = await api('me'); } catch (e) {
    me = null; if (e.code !== 'signed_out') return app.replaceChildren(h('div', { class: 'login' }, h('h1', {}, t('app')), h('p', { class: 'err', role: 'alert' }, msg(e)), btn(t('retry'), boot, 'main'))); // no answer is not the same as signed out
  }
  route(); lookGone();
}
addEventListener('hashchange', route); boot();

export { $, dlg, t, h, uuid, rub, cash, day, today, money, plain, sum, need, moneyInput, api, msg, toast, field, btn, form, pop, partyPick, say, row, datePick, route, sure, openEdit, handForm, expForm, takeFile, lang, me };
