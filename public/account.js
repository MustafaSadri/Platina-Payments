// Used by both the page and the server, so they always agree on a phone or card number and on the ready note.
const luhn = d => [...d].reverse().reduce((s, c, i) => { let n = Number(c); if (i % 2 && (n *= 2) > 9) n -= 9; return s + n; }, 0) % 10 === 0;
// Returns the number as it is saved, or null if it can't be right. Only the last 4 digits of a card number are kept.
export function readAccount(s) {
  s = String(s ?? '').trim(); if (!/^[\d\s()+\-*•.]+$/.test(s)) return null;
  const d = s.replace(/\D/g, '');
  if (d.length === 4) return 'card *' + d;
  if (d.length >= 16 && d.length <= 19) return luhn(d) ? 'card *' + d.slice(-4) : null;
  const ru = s[0] === '+' ? (d.length === 11 && d[0] === '7' ? d.slice(1) : '') : d.length === 11 && /^[78]/.test(d) ? d.slice(1) : d.length === 10 && d[0] === '9' ? d : '';
  if (ru) return `+7 (${ru.slice(0, 3)}) ${ru.slice(3, 6)}-${ru.slice(6, 8)}-${ru.slice(8)}`;
  return s[0] === '+' && d[0] !== '7' && d.length >= 8 && d.length <= 15 ? '+' + d : null;
}
export const CARD_NOTE = 'transfer to alex card';
export const cardNote = ({ account, bank, provider }) => ['transfer to', account, bank && bank.toLowerCase(), provider && `(${provider})`].filter(Boolean).join(' ');

// USDT and roubles are whole hundredths. Any two of USDT, rate and roubles give the third.
export const WALLET = 'Alex wallet', HOLDERS = ['Rupin', 'Manpreet', WALLET];
export const goodRate = r => typeof r === 'number' && r >= 1 && r <= 1000 && Number(r.toFixed(4)) === r;
export const solve = {
  rub: v => Math.round(v.usdt * v.rate),
  usdt: v => Math.round(v.rub / v.rate),
  rate: v => Number((v.rub / v.usdt).toFixed(4)),
};
// The three agree if the difference is no more than rounding one of them can cause.
export const agree = v => Math.abs(v.usdt * v.rate - v.rub) <= v.usdt * 0.00005 + v.rate / 2 + 1;
export const spaced = c => String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+$)/g, ' ') + (c % 100 ? '.' + String(c % 100).padStart(2, '0') : '');
export const usdtNote = ({ usdt, rate }) => `Crypto: dollar rate ${rate}, usdt ${spaced(usdt)}`;

// The note of money paid to a counterparty from Alex's card, unless Alex writes another one.
export const CARD_OUT = 'paid from alex card';
