// Excel statements: a summary of the balances, a sheet for each person and currency, and the whole journal.
import { xlsx } from './xlsx.js';
import { T } from './public/i18n.js';
import { title, about, other, giver, taker } from './public/entry.js';

const dmy = d => d.split('-').reverse().join('.'), amount = v => (v == null ? null : { v: v / 100, s: 'money' }), txt = v => (v ? { v } : null), col = i => String.fromCharCode(65 + i);
export function statementFile({ list, journal, from, to, user, practice, lang }) {
  const w = T[lang] || T.en, t = (k, ...a) => (w[k] ?? T.en[k] ?? k).replace(/\{(\d)\}/g, (_, i) => a[i]);
  const m = (c, cur) => new Intl.NumberFormat(lang === 'ru' ? 'ru-RU' : 'en-US', { maximumFractionDigits: 2 }).format(c / 100) + ' ' + (cur === 'RUB' ? '₽' : cur);
  const head = l => l.map(([k, num]) => ({ v: t(k), s: num ? 'headnum' : 'head' })), text = e => about(e, t, m).join(' · ');
  const period = from && to ? `${dmy(from)} – ${dmy(to)}` : from ? t('p_since', dmy(from)) : to ? t('p_till', dmy(to)) : t('p_all');
  const sheets = [], summary = [];
  for (const p of list) for (const b of p.books) {
    const n = b.rows.length, totals = (i, v) => n ? { v: v / 100, s: 'total', f: `SUBTOTAL(109,${col(i)}2:${col(i)}${n + 1})` } : null;
    summary.push([{ v: p.name }, { v: b.cur }, amount(b.opening), amount(b.in), amount(b.out), { v: b.closing / 100, s: 'total' }]);
    if (!n && journal) continue;
    sheets.push({ name: `${p.name} ${b.cur}`, widths: [12, 24, 26, 46, 15, 15, 16, 30, 13, 12], table: [0, n], rows: [
      head([['odate'], ['c_what'], ['c_other'], ['c_details'], ['c_in', 1], ['c_out', 1], ['c_balance', 1], ['notes'], ['c_ms'], ['c_by']]),
      ...b.rows.map(e => [{ v: e.date, s: 'date' }, txt(title(e, t)), txt(other(e)), txt(text(e)), e.side === 'in' ? amount(e.amount) : null, e.side === 'out' ? amount(e.amount) : null, amount(e.balance), txt(e.note), txt(e.ms_name), txt(e.by)]),
      [], [{ v: t('c_opening'), s: 'bold' }, null, null, null, null, null, amount(b.opening)], [{ v: t('c_total'), s: 'bold' }, null, null, null, totals(4, b.in), totals(5, b.out)], [{ v: t('c_closing'), s: 'bold' }, null, null, null, null, null, { v: b.closing / 100, s: 'total' }]] });
  }
  if (journal) sheets.push({ name: t('c_journal'), widths: [12, 24, 20, 20, 46, 15, 8, 15, 8, 30, 13, 12, 12], table: [0, journal.length], rows: [
    head([['odate'], ['c_what'], ['r_from'], ['r_to'], ['c_details'], ['c_out', 1], ['c_cur'], ['c_in', 1], ['c_cur'], ['notes'], ['c_ms'], ['c_by'], ['c_state']]),
    ...journal.map(e => [{ v: e.date, s: 'date' }, txt(title(e, t)), txt(giver(e)), txt(taker(e)), txt(text(e)), e.from_id ? amount(e.from_amount) : null, e.from_id ? txt(e.from_cur) : null, e.to_id ? amount(e.to_amount) : null, e.to_id ? txt(e.to_cur) : null, txt(e.note), txt(e.ms_name), txt(e.by), txt(e.off ? t('c_removed') : e.edits ? t('c_edited') : '')])] });
  return xlsx([{ name: t('c_summary'), widths: [34, 12, 18, 18, 18, 18], rows: [[{ v: t('c_title'), s: 'title' }], ...(practice ? [[{ v: t('c_practice'), s: 'bold' }]] : []), [{ v: `${t('c_for')}: ${user.name}` }], [{ v: `${t('period')}: ${period}` }], [],
    head([['name'], ['c_cur'], ['c_opening', 1], ['c_in', 1], ['c_out', 1], ['c_closing', 1]]), ...(summary.length ? summary : [[{ v: t('none') }]])] }, ...sheets]);
}
