// Mustafa's side: what happened to the money after Alex. Only an admin gets here.
// Balances are never stored; they are added up from the view `entries` (db.js).
import { CURS, FIXED, isPrince, toUsd, converted, passedOn, near, goodPair, goodRate } from './public/account.js';
import { statementFile } from './statement.js';

const COLS = ['kind', 'date', 'from_id', 'cur', 'amount', 'costs', 'rate', 'got_cur', 'got', 'rate_usdt', 'rate_usd', 'to_id', 'keeps', 'to_cur', 'to_amount', 'what', 'note', 'ms_id', 'ms_name', 'agent_name'];
export const ALL = ['RUB', ...CURS];

export function books({ db, ms, PR, need, int, str, date, ID, now, audit, party, changes }) {
  const { get, all, run, tx } = db;
  const person = async (v, role) => get('SELECT id,name,purse FROM parties WHERE id=?', await party(v, role));
  // Alex cash and card hold only roubles, his wallet only USDT.
  const fits = (p, cur) => need(!p.purse || (p.purse === 'usdt' ? 'USDT' : 'RUB') === cur, 'purse_cur');
  const costsOf = (v, amount) => { const c = v ?? 0; need(Number.isSafeInteger(c) && c >= 0 && c < amount, 'costs'); return c; };
  const pairOf = b => { const r = { usdt: b.rate_usdt, usd: b.rate_usd }; need(goodPair(r), 'pair'); return r; };
  const rateOf = v => { need(typeof v === 'number' && v > 0 && v < 1e6, 'rate_any'); return v; };
  const text = (v, code, n = 2) => { const s = str(v, 300); need(s.length >= n, code); return s; };

  // Checks one move and works out everything that is saved. The page shows the same numbers, from the same formulas.
  async function build(b, kind) {
    const m = { ...Object.fromEntries(COLS.map(k => [k, null])), kind, date: date(b.date), costs: 0, keeps: 1, what: '', note: str(b.note) };
    if (kind === 'adjust') {
      const p = await person(b.to), add = b.dir === 'add'; need(['add', 'less'].includes(b.dir), 'dir'); need(ALL.includes(b.cur), 'cur'); fits(p, b.cur); m.note = text(b.note, 'reason', 3);
      return Object.assign(m, add ? { to_id: p.id, to_cur: b.cur, to_amount: int(b.amount) } : { from_id: p.id, cur: b.cur, amount: int(b.amount) });
    }
    const from = await person(b.from); m.from_id = from.id; m.amount = int(b.amount); m.cur = ['convert', 'pass'].includes(kind) ? 'RUB' : b.cur; need(ALL.includes(m.cur), 'cur'); fits(from, m.cur);
    if (kind === 'expense') { m.what = text(b.what, 'what'); return m; }
    if (kind === 'goods') { m.what = text(b.what, 'goods'); return m; }
    const to = await person(b.to, kind === 'pass' ? 'collector' : 'holder'); m.to_id = to.id;
    if (kind === 'pass') { need(to.id !== from.id, 'same_person'); fits(to, 'RUB'); m.to_cur = 'RUB'; m.to_amount = m.amount; return m; }
    if (kind === 'convert') {
      need(['USDT', 'USD'].includes(b.got_cur), 'cur'); need(goodRate(b.rate), 'rate'); m.costs = costsOf(b.costs, m.amount); m.rate = b.rate; m.got_cur = b.got_cur; m.got = int(b.got); need(near(m.got, converted(m)), 'math');
      m.to_cur = m.got_cur; m.to_amount = m.got;
      if (isPrince(to.name) && m.got_cur === 'USDT') { const r = pairOf(b); m.rate_usdt = r.usdt; m.rate_usd = r.usd; m.to_cur = 'USD'; m.to_amount = int(toUsd(m.got, r)); }
      fits(to, m.to_cur); return m;
    }
    need(CURS.includes(m.cur) && CURS.includes(b.pay), 'cur'); m.keeps = b.keeps ? 1 : 0; m.to_cur = b.pay; if (m.keeps) fits(to, b.pay);
    need(to.id !== from.id || (m.cur !== b.pay && m.keeps), 'same_person'); need(!(isPrince(to.name) && m.keeps && b.pay === 'USDT'), 'prince_usd');
    const pair = m.cur !== b.pay && m.cur !== 'INR' && b.pay !== 'INR', down = m.cur === 'USDT' && b.pay === 'USD'; let r = null;
    if (pair) { r = pairOf(b); m.rate_usdt = r.usdt; m.rate_usd = r.usd; } else if (m.cur !== b.pay) m.rate = rateOf(b.rate);
    if (!down) m.costs = costsOf(b.costs, m.amount);
    m.to_amount = int(b.given); need(near(m.to_amount, passedOn({ cur: m.cur, pay: b.pay, amount: m.amount, costs: m.costs, rate: m.rate, r })), 'math'); if (m.cur === b.pay) need(m.to_amount === m.amount - m.costs, 'math');
    if (down) m.costs = m.amount - m.to_amount; // the difference between USDT and USD is the cost
    return m;
  }
  const KINDS = ['convert', 'expense', 'pass', 'settle', 'goods', 'adjust'];
  const insert = (u, id, m) => run(`INSERT INTO moves(id,practice,user_id,created_at,${COLS}) VALUES(?,?,?,?,${COLS.map(() => '?')})`, id, PR, u.id, now(), ...COLS.map(k => m[k]));
  const one = async id => { const m = await get('SELECT * FROM moves WHERE id=? AND practice=? AND cancelled_at IS NULL', id, PR); need(m, 'not_found', 404); return m; };

  // Payments in MoySklad that were not made in this app: by other people, for another office, or typed in directly.
  const usedOf = async (ids, but) => new Map((await all("SELECT ms_id, SUM(COALESCE(to_amount,amount)) s FROM moves WHERE kind IN('outside','skip') AND cancelled_at IS NULL AND practice=? AND ms_id=ANY(?) AND id<>? GROUP BY ms_id", PR, ids, but || '')).map(x => [x.ms_id, x.s]));
  async function outsideDoc(id) {
    need(ID.test(id), 'invalid'); need(!await get('SELECT 1 FROM payments WHERE ms_id=?', id), 'ours');
    const d = await ms.payment(id); need(d.applicable && !d.virtual, 'outside_gone', 409); return { ...d, agentName: d.agentName || (await ms.agent(d.agent)).name };
  }

  // ---- statements ----
  const NAMED = `SELECT e.*, a.name from_name, b.name to_name, us.name by FROM entries e LEFT JOIN parties a ON a.id=e.from_id LEFT JOIN parties b ON b.id=e.to_id LEFT JOIN users us ON us.id=e.user_id WHERE e.practice=${PR}`;
  const day = (q, k) => { const v = q.get(k) || ''; if (v) { need(/^20\d\d-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)), 'date'); } return v; };
  // One person's account, one book for each currency: what was there before, every entry with the balance after it, and what is left.
  async function account(id, from, to, removed) {
    const l = await all(`${NAMED} AND (e.from_id=? OR e.to_id=?) AND e.date<=? ${removed ? '' : 'AND e.off=0'} ORDER BY e.date, e.created_at, e.id`, id, id, to || '9999'), by = new Map();
    for (const e of l) for (const side of ['in', 'out']) {
      if ((side === 'in' ? e.to_id : e.from_id) !== id) continue;
      const cur = side === 'in' ? e.to_cur : e.from_cur, amount = side === 'in' ? e.to_amount : e.from_amount, b = by.get(cur) || { cur, opening: 0, in: 0, out: 0, closing: 0, rows: [] }; by.set(cur, b);
      const d = e.off ? 0 : side === 'in' ? amount : -amount; b.closing += d;
      if (from && e.date < from) { b.opening += d; continue; }
      if (!e.off) b[side] += amount; b.rows.push({ ...e, side, amount, balance: b.closing });
    }
    return ALL.filter(c => by.has(c)).map(c => by.get(c));
  }
  const journal = (from, to, removed) => all(`${NAMED} AND e.date>=? AND e.date<=? ${removed ? '' : 'AND e.off=0'} ORDER BY e.date DESC, e.created_at DESC, e.id`, from || '0000', to || '9999');
  async function balances() {
    const sums = await all(`SELECT id,cur,SUM(d) s FROM (SELECT to_id id,to_cur cur,to_amount d FROM entries WHERE off=0 AND practice=${PR} AND to_id IS NOT NULL UNION ALL SELECT from_id,from_cur,-from_amount FROM entries WHERE off=0 AND practice=${PR} AND from_id IS NOT NULL) x GROUP BY id,cur`);
    return (await all('SELECT id,name,role,purse FROM parties ORDER BY id')).map(p => ({ ...p, sums: Object.fromEntries(sums.filter(s => s.id === p.id && s.s).map(s => [s.cur, s.s])) }));
  }

  const ROUTES = {
    'GET books': async () => ({ people: await balances(), pair: await get("SELECT rate_usdt usdt, rate_usd usd FROM moves WHERE practice=? AND cancelled_at IS NULL AND rate_usdt IS NOT NULL ORDER BY created_at DESC LIMIT 1", PR) ?? null }),
    'GET statement': async (u, b, q) => {
      const from = day(q, 'from'), to = day(q, 'to'), off = !!q.get('off'), id = Number(q.get('party')) || 0; need(!from || !to || from <= to, 'period');
      if (id) { const p = await get('SELECT id,name,role FROM parties WHERE id=?', id); need(p, 'not_found', 404); return { person: p, books: await account(id, from, to, off) }; }
      const s = str(q.get('q'), 100).toLowerCase(), limit = Math.min(1000, Number(q.get('limit')) || 100); let l = await journal(from, to, off); if (q.get('kind')) l = l.filter(e => e.type === 'move' && e.sub === q.get('kind'));
      if (s) l = l.filter(e => [e.who, e.what, e.note, e.from_name, e.to_name, e.ms_name, e.by, (e.from_amount || 0) / 100, (e.to_amount || 0) / 100].join(' ').toLowerCase().includes(s));
      return { total: l.length, entries: l.slice(0, limit) };
    },
    'GET history': async (u, b, q) => (await all('SELECT a.at,a.action,a.detail,us.name by FROM audit a LEFT JOIN users us ON us.id=a.user_id WHERE a.ref=? ORDER BY a.id', str(q.get('ref'), 60))).map(x => ({ ...x, detail: x.detail ? JSON.parse(x.detail) : null })),
    'GET moves/:id': async (u, b, q, id) => { const m = await one(id); return { ...m, from: m.from_id && await get('SELECT id,name,role FROM parties WHERE id=?', m.from_id), to: m.to_id && await get('SELECT id,name,role FROM parties WHERE id=?', m.to_id) }; },
    'POST moves': (u, b) => tx(async () => {
      need(ID.test(b.id), 'invalid'); need(KINDS.includes(b.kind), 'invalid'); const m = await build(b, b.kind), old = await get('SELECT * FROM moves WHERE id=?', b.id);
      if (old) return need(COLS.every(k => old[k] === m[k]), 'already_saved', 409);
      await insert(u, b.id, m); await audit(u.id, m.kind, b.id);
    }),
    'POST moves/:id/edit': (u, b, q, id) => tx(async () => {
      const old = await one(id); need(old.edits === b.v, 'changed', 409); let m;
      if (['outside', 'skip'].includes(old.kind)) {
        m = { ...Object.fromEntries(COLS.map(k => [k, old[k]])), date: date(b.date), note: old.kind === 'skip' ? text(b.note, 'reason', 3) : str(b.note) };
        if (old.kind === 'outside') { const d = await outsideDoc(old.ms_id), used = (await usedOf([old.ms_id], id)).get(old.ms_id) || 0; m.to_amount = int(b.amount); need(used + m.to_amount <= d.sum, 'over_payment'); m.to_id = (await person(b.to, 'collector')).id; }
      } else m = await build(b, old.kind);
      const detail = await changes(old, m, COLS); need(detail, 'nochange');
      await run(`UPDATE moves SET ${COLS.map(k => k + '=?')},edits=edits+1 WHERE id=?`, ...COLS.map(k => m[k]), id); await audit(u.id, 'edit', id, detail);
    }),
    'POST moves/:id/remove': (u, b, q, id) => tx(async () => { await one(id); await run('UPDATE moves SET cancelled_at=? WHERE id=?', now(), id); await audit(u.id, 'removed', id); }),
    'GET outside': async (u, b, q) => {
      const l = await ms.received(day(q, 'from') || now().slice(0, 8) + '01'), ours = new Set((await all('SELECT ms_id FROM payments WHERE ms_id=ANY(?)', l.map(d => d.id))).map(x => x.ms_id)), used = await usedOf(l.map(d => d.id));
      return l.filter(d => !ours.has(d.id)).map(d => ({ ...d, left: d.sum - (used.get(d.id) || 0) })).filter(d => d.left > 0);
    },
    // Who has the money of such payments; or, with a reason, that there is nothing to settle.
    'POST outside': async (u, b) => {
      const l = b.items; need(Array.isArray(l) && l.length && l.length <= 30 && new Set(l.map(x => x?.ms_id)).size === l.length && l.every(x => ID.test(x?.id)), 'invalid'); need(['outside', 'skip'].includes(b.kind), 'invalid'); const note = b.kind === 'skip' ? text(b.note, 'reason', 3) : str(b.note);
      const docs = []; for (let i = 0; i < l.length; i += 4) docs.push(...await Promise.all(l.slice(i, i + 4).map(x => outsideDoc(x.ms_id))));
      await tx(async () => {
        const to = b.kind === 'outside' ? await person(b.to, 'collector') : null; if (to) fits(to, 'RUB'); const used = await usedOf(l.map(x => x.ms_id));
        for (const [i, x] of l.entries()) {
          if (await get('SELECT 1 FROM moves WHERE id=?', x.id)) continue; // the same request once more
          const d = docs[i], amount = int(x.amount); need((used.get(x.ms_id) || 0) + amount <= d.sum, 'over_payment');
          await insert(u, x.id, { ...Object.fromEntries(COLS.map(k => [k, null])), kind: b.kind, date: d.date, costs: 0, keeps: 1, what: '', note, ms_id: x.ms_id, ms_name: d.name, agent_name: d.agentName, ...(to ? { to_id: to.id, to_cur: 'RUB', to_amount: amount } : { cur: 'RUB', amount }) }); await audit(u.id, b.kind, x.id);
        }
      });
    },
  };
  // The Excel file of what is on the screen: one person, or everybody with a sheet for each account and the whole journal.
  async function file(u, q) {
    const from = day(q, 'from'), to = day(q, 'to'), id = Number(q.get('party')) || 0; need(!from || !to || from <= to, 'period'); const people = (await all('SELECT id,name FROM parties ORDER BY id')).filter(p => !id || p.id === id); need(people.length, 'not_found', 404);
    const list = []; for (const p of people) list.push({ ...p, books: await account(p.id, from, to, false) });
    const slug = id ? '-' + people[0].name.replace(/[^\w]+/g, '-').toLowerCase().replace(/^-+|-+$/g, '') : '';
    return { name: `platina-statement${slug}${from || to ? '-' + [from, to].filter(Boolean).join('_') : ''}.xlsx`, bytes: statementFile({ list, journal: id ? null : (await journal(from, to, true)).reverse(), from, to, user: u, practice: PR, lang: q.get('lang') }) };
  }
  return { ROUTES, file };
}
