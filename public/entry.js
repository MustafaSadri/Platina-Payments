// How an entry of the book reads, on the screen and in Excel alike. t(key, ...) gives the text, m(amount, currency) the money.
export const title = (e, t) => e.type === 'move' ? t('k_' + e.sub) : t('k_' + (e.type === 'payment' && e.sub === 'adjust' ? 'virtual' : e.type));
export function about(e, t, m) {
  const l = [];
  if (e.type === 'hand') l.push(t('ofpayment', e.who));
  if (e.type === 'payment' && e.sub === 'card3') l.push(t(e.sub));
  if (e.type === 'payment' && e.sub === 'adjust') l.push(m(e.rub, 'RUB'));
  if (e.sub === 'skip') l.push(m(e.from_amount, 'RUB'));
  if (e.what) l.push(e.what);
  if (e.type === 'move' && e.sub === 'convert') { l.push(m(e.from_amount, 'RUB') + ' → ' + m(e.got, e.got_cur)); if (e.got_cur !== e.to_cur) l.push(t('asusd', m(e.to_amount, 'USD'))); }
  if (e.type === 'move' && e.sub === 'settle') { if (e.from_cur !== e.to_cur) l.push(m(e.from_amount, e.from_cur) + ' → ' + m(e.to_amount, e.to_cur)); if (!e.to_id) l.push(t('paidfor', e.who)); }
  if (e.rate) l.push(t('atrate', Number(e.rate.toFixed(6))));
  if (e.rate_usdt) l.push(`USDT ${e.rate_usdt}, USD ${e.rate_usd}`);
  if (e.costs) l.push(t('withcosts', m(e.costs, e.from_cur)));
  return l;
}
// Where it came from or went to, seen from one person; or from and to, when nobody is chosen.
export const giver = e => e.from_name || (e.type === 'payment' || e.sub === 'outside' || e.sub === 'skip' ? e.who : ''), taker = e => e.to_name || (e.type === 'payout' || e.sub === 'settle' ? e.who : '');
export const other = e => e.side === 'in' ? giver(e) : e.side === 'out' ? taker(e) : [giver(e), taker(e)].filter(Boolean).join(' → ');
