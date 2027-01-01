import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, DbError } from './db.js';
import { backup, restore, newestCopy } from './copies.js';
import { report, PARTS } from './reports.js';
import { books } from './books.js';
import { moysklad, practice, MsError } from './moysklad.js';
import { readAccount, cardNote, CARD_NOTE, CARD_OUT, WALLET, HOLDERS, goodRate, agree, usdtNote } from './public/account.js';

const HERE = dirname(fileURLToPath(import.meta.url)), E = process.env;
if (existsSync(join(HERE, '.env')) && !E.NO_ENV_FILE) process.loadEnvFile(join(HERE, '.env'));
const DATA = E.DATA_DIR || join(HERE, 'data');
const quit = m => { console.error('\n' + m + '\n'); process.exit(1); };
if (!/^postgres(ql)?:\/\/[^:]+:[^@]+@/.test(E.DATABASE_URL || '')) quit('The database is not connected yet. Copy the connection string from console.neon.tech and put it in the file .env after DATABASE_URL= , then start again.');
let db; try { db = await openDb(E.DATABASE_URL); } catch (e) { quit(e instanceof DbError ? `The database did not answer (${e.why}). Check the internet and DATABASE_URL in .env, then start again. Nothing was lost.` : 'The database could not be prepared, and nothing in it was changed: ' + (e.code === 'ERR_INVALID_URL' ? 'DATABASE_URL in .env is not a valid address' : e.message)); }
const { get, all, run, tx } = db;
const now = () => new Date().toISOString();
const audit = (user, action, ref, detail) => run('INSERT INTO audit(at,user_id,action,ref,detail) VALUES(?,?,?,?,?)', now(), user, action, ref ?? null, detail ? JSON.stringify(detail) : null);

// ---- accounts, managed from the command line ----
const sha = s => createHash('sha256').update(s).digest('hex');
const hashPw = p => { const s = randomBytes(16); return s.toString('hex') + ':' + scryptSync(p, s, 32).toString('hex'); };
const checkPw = (p, h) => { const [s, k] = h.split(':'); return timingSafeEqual(scryptSync(p, Buffer.from(s, 'hex'), 32), Buffer.from(k, 'hex')); };
const DUMMY = hashPw(randomBytes(8).toString('hex'));
const [, , COMMAND, ...ARGS] = process.argv;
// Before anything else: a check that this is not an empty database opened by mistake.
if (COMMAND !== 'restore') {
  const last = newestCopy(DATA);
  if (last?.count && !await get('SELECT 1 FROM payments UNION ALL SELECT 1 FROM expenses UNION ALL SELECT 1 FROM moves LIMIT 1')) quit(`This database is empty, but the copy ${last.file} has ${last.count} records. Is DATABASE_URL in .env the right one? If it is, and the records should be put back, run: npm run restore -- "${last.file}"`);
}
if (['adduser', 'addadmin', 'password', 'backup', 'restore'].includes(COMMAND)) {
  const [login, ...name] = ARGS, pw = randomBytes(9).toString('base64url');
  try {
    if (COMMAND === 'backup') console.log('Copy saved: ' + await backup(db, DATA));
    else if (COMMAND === 'restore') {
      if (!login || !existsSync(login)) quit('Usage: npm run restore -- <file from data/backups>   (only into an empty database)');
      const m = await restore(db, DATA, login); console.log(`Put back and compared: ${m.payments} payments, ${m.handovers} handovers, ${m.expenses} expenses, ${m.moves} moves, ${m.proofs} proofs.`);
    } else {
      if (!/^[a-z0-9._-]{2,40}$/.test(login || '')) quit('Usage: npm run adduser -- <login> <name>   or   npm run addadmin -- <login> <name>   or   npm run password -- <login>');
      if (COMMAND !== 'password') {
        if (await get('SELECT 1 FROM users WHERE login=?', login)) quit('That login already exists');
        await run("INSERT INTO users(login,name,role,hash) VALUES(?,?,?,?)", login, name.join(' ') || login, COMMAND === 'addadmin' ? 'admin' : 'cashier', hashPw(pw));
      } else {
        if (!(await run('UPDATE users SET hash=? WHERE login=?', hashPw(pw), login)).changes) quit('No such login');
        await run('DELETE FROM sessions WHERE user_id=(SELECT id FROM users WHERE login=?)', login);
      }
      console.log(`Login: ${login}\nPassword: ${pw}`);
    }
  } catch (e) { quit(e.message); }
  process.exit(0);
}

// While the project is being built, NO_LOGIN=alex,mustafa:admin opens these people's dashboards without a password; the first one at the start.
// It works only from this computer: never on a public address, through a proxy, or under another site's name.
// Render reaches the app from outside, so there it listens on every address; NO_LOGIN then refuses to start.
const HOST = E.HOST || (E.RENDER ? '0.0.0.0' : '127.0.0.1'), LOCAL = /^(localhost|127\.0\.0\.1)(:\d+)?$/, OPEN = (E.NO_LOGIN || '').toLowerCase().split(',').map(x => x.trim().split(':')).filter(x => x[0]);
if (OPEN.length) {
  if (!['127.0.0.1', 'localhost'].includes(HOST)) { console.error('NO_LOGIN works only on this computer. Remove NO_LOGIN or HOST from .env.'); process.exit(1); }
  for (const [login, role] of OPEN) await run('INSERT INTO users(login,name,role,hash) VALUES(?,?,?,?) ON CONFLICT(login) DO NOTHING', login, login[0].toUpperCase() + login.slice(1), role === 'admin' ? 'admin' : 'cashier', hashPw(randomBytes(18).toString('hex')));
}
const openUser = req => {
  if (!OPEN.length || !LOCAL.test(req.headers.host || '') || req.headers['x-forwarded-for']) return null;
  const as = /(?:^|;\s*)as=([a-z0-9._-]+)/.exec(req.headers.cookie || '')?.[1]; return get('SELECT * FROM users WHERE login=? AND active=1', (OPEN.find(x => x[0] === as) || OPEN[0])[0]);
};

const ms = E.MOYSKLAD_TOKEN ? moysklad({ token: E.MOYSKLAD_TOKEN, url: E.MOYSKLAD_URL || undefined }) : practice();
// Who the payment belongs to in MoySklad: MOYSKLAD_OWNERS=login:employee id, separated by commas.
const OWNERS = new Map((E.MOYSKLAD_OWNERS || '').split(',').filter(Boolean).map(x => x.split(':').map(y => y.trim())));
const PR = ms.live ? 0 : 1; // practice entries are never mixed with real ones, nor sent later

// ---- checks ----
class Bad extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status; } }
const need = (ok, code, status) => { if (!ok) throw new Bad(code, status); };
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const int = v => { need(Number.isSafeInteger(v) && v > 0 && v < 1e14, 'amount'); return v; };
const str = (v, n = 500) => { need(v == null || typeof v === 'string', 'invalid'); return (v || '').trim().slice(0, n); };
const date = v => {
  need(typeof v === 'string' && /^20\d\d-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, 'date');
  need(v <= new Date(Date.now() + 864e5).toISOString().slice(0, 10), 'future'); // one day of slack for time zones
  return v;
};

// ---- payments and handovers ----
const saveAgents = async l => { const by = [...new Map(l.map(a => [a.id, a])).values()]; if (by.length) await run('INSERT INTO agents(id,name) SELECT * FROM unnest(?::text[],?::text[]) ON CONFLICT(id) DO UPDATE SET name=excluded.name WHERE agents.name<>excluded.name', by.map(a => a.id), by.map(a => a.name)); };
// Money already saved here for an order, but not yet counted by MoySklad. `but` is the payment that is being changed.
const reservedFor = async (ids, but = '') => { const m = new Map((await all(`SELECT o.order_id id, SUM(o.amount) s FROM payment_orders o JOIN payments p ON p.id=o.payment_id
  WHERE o.order_id=ANY(?) AND o.dropped=0 AND p.practice=? AND p.cancelled_at IS NULL AND p.ms_status<>'sent' AND p.ms_id IS NULL AND p.id<>? GROUP BY o.order_id`, ids, PR, but)).map(x => [x.id, x.s])); return id => m.get(id) || 0; };

// A person by number or by name; a new name is added. Alex's own accounts can be chosen only where Mustafa settles or corrects.
async function party(v, role = 'collector', own = false) {
  const l = await all('SELECT id,name,purse FROM parties'); let p;
  if (Number.isInteger(v?.party_id)) { p = l.find(x => x.id === v.party_id); need(p, 'party'); } else { const name = str(v?.party_name, 80); need(name, 'party'); p = l.find(x => x.name.toLowerCase() === name.toLowerCase()) || await get('INSERT INTO parties(name,role) VALUES(?,?) RETURNING id,name,purse', name, role); }
  need(own || !p.purse, 'party'); return p.id;
}
async function addHandover(u, p, h) {
  need(ID.test(h?.id), 'invalid');
  if (await get('SELECT 1 FROM handovers WHERE id=? AND payment_id=?', h.id, p.id)) return;
  const amount = int(h.amount), used = (await get('SELECT COALESCE(SUM(amount),0) s FROM handovers WHERE payment_id=? AND cancelled_at IS NULL', p.id)).s;
  need(used + amount <= p.amount, 'over_payment');
  const to = await party(h);
  await run('INSERT INTO handovers(id,payment_id,party_id,amount,date,note,user_id,created_at) VALUES(?,?,?,?,?,?,?,?)', h.id, p.id, to, amount, date(h.date), str(h.note), u.id, now());
  await audit(u.id, 'handover', h.id, { payment: p.id, party: to, amount });
}
// Alex sees and changes only his own entries, an admin everybody's.
const mine = u => u.role === 'admin' ? 'TRUE' : 'user_id=' + Number(u.id);
const ownOnly = u => need(u.role === 'cashier', 'not_found', 404); // new money is entered by the one who has the cash, the card and the wallet
const cashier = async u => u.role === 'admin' ? await get("SELECT * FROM users WHERE role='cashier' ORDER BY id LIMIT 1") || u : u;
// What an edit changed, old and new, for the history. People are written down by name.
async function changes(old, now, keys) {
  const d = {}; for (const k of keys) if ((old[k] ?? '') !== (now[k] ?? '')) { let pair = [old[k] ?? null, now[k] ?? null]; if (/^(from|to|party)_id$/.test(k)) pair = await Promise.all(pair.map(async id => id && (await get('SELECT name FROM parties WHERE id=?', id)).name)); d[k] = pair; }
  return Object.keys(d).length ? d : null;
}
const payment = async (u, id) => { const p = await get(`SELECT * FROM payments WHERE id=? AND practice=? AND ${mine(u)}`, id, PR); need(p, 'not_found', 404); return p; };
// Everything about a list of payments, read in three questions however long the list is.
const group = l => { const m = new Map(); for (const { payment_id: k, ...x } of l) m.has(k) ? m.get(k).push(x) : m.set(k, [x]); return k => m.get(k) || []; };
async function showAll(l) {
  const ids = l.map(p => p.id); if (!ids.length) return [];
  const [files, orders, hands, names] = (await Promise.all([
    all('SELECT payment_id,id,name,ms_status status,ms_error error FROM files WHERE payment_id=ANY(?) ORDER BY n', ids),
    all('SELECT payment_id,order_id id,name,amount FROM payment_orders WHERE payment_id=ANY(?) AND dropped=0 ORDER BY n', ids),
    all('SELECT h.payment_id,h.id,h.amount,h.date,h.note,h.edits v,h.party_id,x.name party FROM handovers h JOIN parties x ON x.id=h.party_id WHERE h.payment_id=ANY(?) AND h.cancelled_at IS NULL ORDER BY h.created_at,h.n', ids),
    all('SELECT id payment_id,name FROM users')])).map(group);
  return l.map(p => ({
    id: p.id, v: p.edits, by: names(p.user_id)[0]?.name, agentId: p.agent_id, officeId: p.office_id, out: !!p.out, date: p.date, method: p.method, amount: p.amount, agent: p.agent_name, office: p.office_name, note: p.note, cancelled: !!p.cancelled_at, provider: p.provider, account: p.account, bank: p.bank, usdt: p.usdt, rate: p.rate, holder: p.holder,
    files: files(p.id), orders: orders(p.id), handovers: hands(p.id),
    ms: { status: p.ms_status, name: p.ms_name, error: p.ms_error, gone: p.ms_gone, goneAt: p.ms_gone_at, made: !!p.ms_id },
    links: p.ms_links ? JSON.parse(p.ms_links).map(l => ({ type: l.type, name: l.name, amount: l.amount })) : [],
  }));
}

// ---- sending to MoySklad, one payment at a time ----
// The comment in MoySklad: cash is marked CASH, a card payment carries its note, which the form fills in beforehand.
// An adjustment (a discount, a rebate) settles orders without any money, so it is in no balance and cannot be handed over. Its comment is the reason.
const METHODS = ['cash', 'card', 'card3', 'usdt', 'adjust'], PROVIDERS = ['Satpal', 'Rupin', 'Sunny'];
const describe = p => p.method === 'cash' ? ['CASH', p.note].filter(Boolean).join('. ') : p.note || (p.out && p.method === 'card' ? CARD_OUT : p.method === 'card' ? CARD_NOTE : p.method === 'usdt' ? usdtNote(p) : cardNote(p));
// Money for an order goes to its invoice when there is one. Without an invoice, or beyond what the invoice has left, it goes to the order itself.
// This is decided at the moment of sending, so an invoice made in the meantime is used.
async function linksOf(p, own) {
  if (p.out) return all("SELECT 'invoicein' type,order_id id,name,amount FROM payment_orders WHERE payment_id=? AND dropped=0 ORDER BY n", p.id);
  const links = [];
  for (const x of await all('SELECT * FROM payment_orders WHERE payment_id=? AND dropped=0 ORDER BY n', p.id)) {
    let left = x.amount;
    for (const i of await ms.unpaidInvoices(await ms.order(x.order_id), own)) {
      const amount = Math.min(left, i.due); if (amount > 0) links.push({ type: 'invoiceout', id: i.id, name: i.name, amount }); left -= amount;
    }
    if (left > 0) links.push({ type: 'customerorder', id: x.order_id, name: x.name, amount: left });
  }
  return links;
}
const momentOf = p => { const t = new Date(Date.now() + 3 * 36e5).toISOString(); return p.date + ' ' + (p.date === t.slice(0, 10) ? t.slice(11, 19) : '12:00:00'); }; // Moscow time
// Two copies of the app can be running for a moment while a new version is put online. Whoever takes a payment has it for LEASE;
// the other one leaves it alone. After a crash it is taken up again when that time is over.
const LEASE = 180000, pause = (e, tries) => Date.now() + Math.max(e.after || 0, Math.min(6e5, 5000 * 2 ** Math.min(tries, 7)));
async function send(p) { // p.ms_attempts already counts this try
  const mine = "WHERE id=? AND ms_status='queued' AND ms_attempts=?";
  try {
    // On any later try the payment is looked up by its own ID first, so it is never created twice.
    let doc = p.ms_id ? { id: p.ms_id, name: p.ms_name } : p.ms_attempts > 1 || p.ms_edit ? await ms.findPayment(p.id, p.out) : null;
    if (!doc || p.ms_edit) { // ms_edit: the payment was changed here, so the one in MoySklad has to be changed too
      const own = doc && !p.out ? (await ms.payment(doc.id, p.out)).links : [], links = await linksOf(p, id => own.find(l => l.id === id)?.amount || 0), { login } = await get('SELECT login FROM users WHERE id=?', p.user_id);
      if (!(await run('UPDATE payments SET ms_links=?,ms_next=? ' + mine, JSON.stringify(links), Date.now() + LEASE, p.id, p.ms_attempts)).changes) return; // somebody else took it over
      const made = await ms.createPayment({ ...p, links, moment: momentOf(p), description: describe(p), owner: OWNERS.get(login) }, doc?.id); doc = { id: made.id, name: made.name ?? doc?.name };
    }
    await run("UPDATE payments SET ms_status='sent',ms_id=?,ms_name=?,ms_error=NULL,ms_next=0,ms_edit=0 WHERE id=? AND ms_status='queued'", doc.id, doc.name ?? null, p.id);
  } catch (e) {
    if (e instanceof DbError) throw e; // it stays queued, and is looked up in MoySklad on the next try
    if (!(e instanceof MsError)) console.error(e);
    await run('UPDATE payments SET ms_status=?,ms_error=?,ms_next=? ' + mine, e.retry ? 'queued' : 'error', String(e.message).slice(0, 500), pause(e, p.ms_attempts), p.id, p.ms_attempts);
  }
}
// Proofs are attached once the payment exists in MoySklad, so a problem with a file never holds up the payment.
async function sendFile(f) {
  try {
    if (f.ms_attempts === 1 || !(await ms.fileNames(f.doc, f.out)).includes(f.name)) await ms.addFile(f.doc, f.name, (await get('SELECT bytes FROM file_data WHERE file_id=?', f.id)).bytes, f.out);
    await run("UPDATE files SET ms_status='sent',ms_error=NULL WHERE id=?", f.id);
  } catch (e) {
    if (e instanceof DbError) throw e;
    if (!(e instanceof MsError)) console.error(e);
    await run("UPDATE files SET ms_status=?,ms_error=?,ms_next=? WHERE id=? AND ms_status='queued' AND ms_attempts=?", e.retry ? 'queued' : 'error', String(e.message).slice(0, 500), pause(e, f.ms_attempts), f.id, f.ms_attempts);
  }
}
const WAITING = "practice=0 AND ms_status='queued'", READY = "FROM files f JOIN payments p ON p.id=f.payment_id WHERE p.practice=0 AND p.ms_status='sent' AND f.ms_status='queued'";
const take = () => get(`UPDATE payments SET ms_attempts=ms_attempts+1,ms_next=? WHERE id=(SELECT id FROM payments WHERE ${WAITING} AND ms_next<=? ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, Date.now() + LEASE, Date.now());
const takeFile = () => get(`UPDATE files x SET ms_attempts=x.ms_attempts+1,ms_next=? FROM payments q WHERE q.id=x.payment_id AND x.id=(SELECT f.id ${READY} AND f.ms_next<=? ORDER BY f.n LIMIT 1 FOR UPDATE OF f SKIP LOCKED) RETURNING x.*,q.ms_id doc,q.out`, Date.now() + LEASE, Date.now());
// The queue asks the database only when something is waiting, so that Neon can go to sleep when nobody uses the app.
let pumping = null, alarm;
function pump() {
  if (!ms.live) return Promise.resolve();
  return pumping ||= (async () => {
    await null; // so that `pumping` is set before the work can finish, even when nothing is queued
    clearTimeout(alarm); let next = null;
    try {
      for (let p; (p = await take());) await send(p);
      for (let f; (f = await takeFile());) await sendFile(f);
      next = (await get(`SELECT MIN(t) t FROM (SELECT MIN(ms_next) t FROM payments WHERE ${WAITING} UNION ALL SELECT MIN(f.ms_next) ${READY}) x`)).t;
    } catch (e) { console.error(e instanceof DbError ? e.message : e); next = Date.now() + 30000; } finally { pumping = null; }
    if (next !== null) alarm = setTimeout(pump, Math.min(6e5, Math.max(250, next - Date.now())));
  })();
}
// If the queue was just finishing when something new came, it is run once more.
const push = async () => { if (pumping) await pumping; return pump(); };
const pumpFor = t => { let timer; return Promise.race([push(), new Promise(ok => { timer = setTimeout(ok, t); })]).finally(() => clearTimeout(timer)); };

// ---- payments that were deleted or un-posted in MoySklad ----
// They are only marked, so that Alex is warned. Balances and handovers stay as they are until somebody settles them.
// The mark goes away by itself when the payment is restored. If MoySklad doesn't answer, nothing is changed.
const GONE = "practice=0 AND ms_status='sent' AND ms_gone IS NOT NULL AND cancelled_at IS NULL";
let checking = false, checked = 0;
async function checkGone() {
  if (!ms.live || checking) return;
  checking = true; checked = Date.now();
  try {
    const l = await all("SELECT id,out,ms_id,ms_gone,ms_gone_at FROM payments WHERE practice=0 AND ms_status='sent' AND ms_id IS NOT NULL AND cancelled_at IS NULL");
    const gone = new Map((await Promise.all([0, 1].map(out => ms.gone(l.filter(p => p.out === out).map(p => p.ms_id), out)))).flat().map(g => [g.id, g]));
    await tx(async () => {
      for (const p of l) {
        const g = gone.get(p.ms_id), why = g?.why ?? null; if (why === p.ms_gone) continue;
        await run('UPDATE payments SET ms_gone=?,ms_gone_at=? WHERE id=?', why, g ? g.on || now().slice(0, 10) : null, p.id);
        await audit(null, why ? 'ms_' + why : 'ms_restored', p.id);
      }
    });
  } catch (e) { if (!(e instanceof MsError)) console.error(e instanceof DbError ? e.message : e); } finally { checking = false; }
}

// ---- proofs: photos, screenshots and PDFs ----
const MAX_FILE = 10 * 2 ** 20, MAX_FILES = 5;
const KINDS = [['image/jpeg', '.jpg', b => b.subarray(0, 3).toString('hex') === 'ffd8ff'], ['image/png', '.png', b => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'],
  ['image/webp', '.webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'], ['application/pdf', '.pdf', b => b.toString('latin1', 0, 5) === '%PDF-']];
// The Excel report for a period, with the parts and the people that were ticked.
async function excel(u, q) {
  const day = k => { const v = q.get(k) || ''; if (v) need(/^20\d\d-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, 'date'); return v; };
  const from = day('from'), to = day('to'), list = k => [...new Set((q.get(k) || '').split(',').filter(Boolean))]; need(!from || !to || from <= to, 'period');
  const parts = list('parts'), ids = list('people').map(Number), people = (await ROUTES['GET parties'](u)).filter(p => ids.includes(p.id)); need(parts.every(p => PARTS.includes(p)) && people.length === ids.length, 'invalid'); need(parts.length + people.length, 'nothing');
  return { name: `platina-report${from || to ? '-' + [from, to].filter(Boolean).join('_') : ''}.xlsx`, bytes: await report({ q: all, user: u, practice: PR, from, to, parts, people, lang: q.get('lang'), wallet: WALLET }) };
}
async function saveFile(u, req, q) {
  need(KINDS.some(k => k[0] === req.headers['content-type']), 'file_type', 415); sameSite(req);
  const id = q.get('id') || ''; need(ID.test(id), 'invalid');
  const bytes = await readAll(req, MAX_FILE, 'file_size'), kind = KINDS.find(k => k[2](bytes)); need(kind, 'file_type', 415); // the content decides, not the name
  // The end of the ID makes the name unique, so a repeat can tell whether this file is already in MoySklad.
  const base = str(q.get('name'), 200).replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} _()-]+/gu, '_').slice(0, 80) || 'proof';
  await tx(async () => {
    const old = await get('SELECT user_id FROM files WHERE id=?', id); if (old) return need(old.user_id === u.id, 'invalid');
    await run('INSERT INTO files(id,user_id,name,type,size,created_at,ms_status) VALUES(?,?,?,?,?,?,?)', id, u.id, `${base}-${id.slice(-6)}${kind[1]}`, kind[0], bytes.length, now(), PR ? 'practice' : 'queued');
    await run('INSERT INTO file_data VALUES(?,?)', id, bytes);
  });
  return { id };
}
const checkFiles = l => need(Array.isArray(l) && l.length <= MAX_FILES && l.every(f => typeof f === 'string') && new Set(l).size === l.length, 'files');
const attach = async (u, id, l) => { for (const f of l) need((await run('UPDATE files SET payment_id=? WHERE id=? AND user_id=? AND payment_id IS NULL', id, f, u.id)).changes, 'files'); };
// Files whose payment was never saved are dropped after a day.
const tidy = () => run('DELETE FROM files WHERE payment_id IS NULL AND created_at<?', new Date(Date.now() - 864e5).toISOString());
const statusOf = async id => ({ id, ms: await get('SELECT ms_status status,ms_name name,ms_error error FROM payments WHERE id=?', id) });

const checkCoin = (usdt, rate, rub) => { need(Number.isSafeInteger(usdt) && usdt > 0 && usdt < 1e12, 'usdt'); need(goodRate(rate), 'rate'); need(agree({ usdt, rate, rub }), 'usdt_math'); };

// The payment that is being changed: what it is linked to in MoySklad now, and which orders it was entered for.
async function editing(u, q) {
  if (!q.get('edit')) return { old: null, own: [], more: [] };
  const old = await payment(u, q.get('edit')); return { old, own: old.ms_id ? (await ms.payment(old.ms_id, old.out)).links : [], more: (await all('SELECT order_id FROM payment_orders WHERE payment_id=? AND dropped=0 ORDER BY n', old.id)).map(x => x.order_id) };
}
const handover = async (u, id) => { const h = await get('SELECT * FROM handovers WHERE id=? AND cancelled_at IS NULL', id); need(h, 'not_found', 404); const p = await payment(u, h.payment_id); need(!p.cancelled_at, 'cancelled'); return { h, p }; };
const found = async (fn, code) => { try { return await fn(); } catch (e) { if (e instanceof MsError && e.status === 404) throw new Bad(code); throw e; } };
// Everything about a payment is checked against MoySklad as it is now. `own` is what the payment that is being changed is linked to there already.
async function parts(l, load, agent, code, own) {
  const orders = []; let total = 0, org = null;
  for (const x of l) {
    const part = int(x?.amount), id = str(x.id, 60); need(!orders.some(o => o.id === id), 'invalid');
    const o = await found(() => load(id), code), free = own.filter(k => k.id === id || o.invoiceIds?.includes(k.id)).reduce((n, k) => n + k.amount, 0); need(o.agent === agent.id && o.applicable && !o.foreign, code); need(!org || org === o.org, 'mixed_org');
    org = o.org; total += part; orders.push({ id, name: o.name, amount: part, due: o.due + free });
  }
  return { orders, total, org };
}
async function officeOf(b) { const l = await ms.offices(), o = l.find(x => x.id === b.office); need(o || !l.length, 'office'); return { office_id: o?.id ?? null, office_name: o?.name ?? null }; }
async function checkIn(u, b, own = []) { // money received
  const amount = int(b.amount), day = date(b.date), aid = str(b.agent, 60); need(METHODS.includes(b.method), 'method'); need(aid, 'agent'); need(Array.isArray(b.orders) && b.orders.length <= 100, 'invalid');
  const lent = b.method === 'card3', account = lent ? readAccount(str(b.account, 60)) : null, bank = lent ? str(b.bank, 60) : null; let provider = null;
  if (lent) { provider = str(b.provider, 80); need(provider, 'provider'); need(account, 'account'); need(bank, 'bank'); provider = (await ROUTES['GET cards'](u)).providers.find(p => p.toLowerCase() === provider.toLowerCase()) || provider; }
  // USDT: MoySklad gets the roubles; the USDT, the rate and who has it stay here.
  const coin = b.method === 'usdt', usdt = coin ? b.usdt : null, rate = coin ? b.rate : null, holder = coin ? b.holder : null; if (coin) { checkCoin(usdt, rate, amount); need(HOLDERS.includes(holder), 'holder'); }
  if (b.method === 'adjust') need(str(b.note).length >= 3, 'reason');
  const agent = await found(() => ms.agent(aid), 'agent'); if (ms.live) await saveAgents([agent]); const office = await officeOf(b), { orders, total, org } = await parts(b.orders, id => ms.order(id), agent, 'order', own);
  need(total <= amount, 'over_orders'); need(total === amount, 'unlinked'); // every rouble must belong to an order
  const party_id = lent ? await party({ party_name: provider }, 'card') : coin ? await party({ party_name: holder }, 'holder', true) : null; // who has the money now, for Mustafa's balances
  return { orders, row: { out: 0, date: day, method: b.method, amount, agent_id: agent.id, agent_name: agent.name, org_id: org, ...office, provider, account, bank, usdt, rate, holder, party_id, note: str(b.note) } };
}
async function checkOut(u, b, own = []) { // money paid to a counterparty
  const amount = int(b.amount), day = date(b.date), aid = str(b.agent, 60); need(['cash', 'card', 'usdt'].includes(b.method), 'source'); need(aid, 'creditor'); need(Array.isArray(b.bills) && b.bills.length <= 100, 'invalid');
  const coin = b.method === 'usdt', usdt = coin ? b.usdt : null, rate = coin ? b.rate : null; if (coin) checkCoin(usdt, rate, amount); // USDT is paid only from Alex's own wallet
  const agent = await found(() => ms.agent(aid), 'creditor'), office = await officeOf(b), { orders, total, org } = await parts(b.bills, id => ms.bill(id), agent, 'bill', own);
  need(total <= amount, 'over_bills'); need(total === amount, 'unlinked_bills');
  return { orders, row: { out: 1, date: day, method: b.method, amount, agent_id: agent.id, agent_name: agent.name, org_id: org, ...office, usdt, rate, holder: coin ? WALLET : null, note: str(b.note) } };
}
async function insertPayment(u, id, row, orders) {
  const all = { id, practice: PR, user_id: u.id, created_at: now(), ms_status: PR ? 'practice' : 'queued', ...row }, keys = Object.keys(all);
  await run(`INSERT INTO payments(${keys}) VALUES(${keys.map(() => '?')})`, ...keys.map(k => all[k]));
  for (const o of orders) await run('INSERT INTO payment_orders(payment_id,order_id,name,amount) VALUES(?,?,?,?)', id, o.id, o.name, o.amount);
}

// ---- what the screens can ask for; everything is limited to the signed-in person's own payments ----
const ROUTES = {
  'GET me': u => ({ name: u.name, login: u.login, role: u.role, practice: !!PR, open: !!OPEN.length, people: OPEN.map(x => x[0]) }),
  // Whose cards were used before, and the numbers used lately, so that nobody has to type a number twice.
  'GET cards': async u => ({
    providers: [...new Set([...PROVIDERS, ...(await all("SELECT DISTINCT provider FROM payments WHERE method='card3' AND practice=? AND cancelled_at IS NULL ORDER BY provider", PR)).map(x => x.provider)])],
    recent: await all(`SELECT provider,account,bank FROM payments WHERE method='card3' AND practice=? AND ${mine(u)} AND cancelled_at IS NULL GROUP BY provider,account,bank ORDER BY MAX(created_at) DESC LIMIT 6`, PR),
    rate: (await get("SELECT rate FROM payments WHERE method='usdt' AND practice=? AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT 1", PR))?.rate ?? null,
  }),
  // Payments that are no longer in MoySklad, for the warning on every screen.
  'GET gone': u => get(`SELECT COUNT(*) count, COALESCE(SUM(amount),0) amount, COUNT(*) FILTER (WHERE method<>'adjust') counted FROM payments WHERE ${GONE} AND ${mine(u)}`),
  'GET parties': u => all(u.role === 'admin' ? 'SELECT id,name,role,purse FROM parties ORDER BY id' : "SELECT id,name FROM parties WHERE role='collector' OR (purse IS NULL AND id IN(SELECT party_id FROM handovers)) ORDER BY id"),
  'GET offices': async () => { const l = await ms.offices(); return { offices: l, usual: l.find(o => o.name === E.MOYSKLAD_OFFICE)?.id || '' }; },
  'GET agents': async (u, b, q) => {
    const s = str(q.get('q'), 100);
    try { const l = await ms.agents(s); if (ms.live) await saveAgents(l); return { agents: l }; } catch (e) {
      if (!(e instanceof MsError) || !e.retry) throw e;
      return { offline: true, agents: (await all('SELECT * FROM agents ORDER BY name')).filter(a => a.name.toLowerCase().includes(s.toLowerCase())).slice(0, 25) };
    }
  },
  'GET orders': async (u, b, q) => { // with edit=payment: as if that payment were not there yet
    const { old, own, more } = await editing(u, q), l = await ms.orders(str(q.get('agent'), 60)), ok = l.filter(o => !o.foreign);
    for (const id of more) if (!ok.some(o => o.id === id)) { const o = await ms.order(id); if (o.agent === q.get('agent')) ok.unshift({ ...o, invoices: [] }); } // paid in full by the payment that is being changed
    const reserved = await reservedFor(ok.map(o => o.id), old?.id); for (const o of ok) o.due += own.filter(k => k.id === o.id || o.invoiceIds?.includes(k.id)).reduce((n, k) => n + k.amount, 0);
    return { hidden: l.length - ok.length, orders: ok.map(o => ({ id: o.id, name: o.name, date: o.date, state: o.state, invoices: o.invoices, sum: o.sum, due: o.due - reserved(o.id) })).filter(o => o.due > 0) };
  },
  'GET similar': async (u, b, q) => {
    const agent = str(q.get('agent'), 60), amount = int(Number(q.get('amount'))), out = q.get('out') ? 1 : 0, day = date(q.get('date')), near = n => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
    const here = await all("SELECT date FROM payments WHERE practice=? AND out=? AND agent_id=? AND amount=? AND date BETWEEN ? AND ? AND cancelled_at IS NULL AND ms_status<>'sent'", PR, out, agent, amount, near(-3), near(3));
    const old = q.get('edit') ? await payment(u, q.get('edit')) : null; if (old) return (await ms.similar(agent, amount, near(-3), near(3), out)).filter(x => x.id !== old.ms_id);
    return [...here, ...(await ms.similar(agent, amount, near(-3), near(3), out)).map(({ name, date }) => ({ name, date }))];
  },
  'POST payments': async (u, b) => { ownOnly(u);
    need(ID.test(b.id), 'invalid'); need(METHODS.includes(b.method), 'method'); need(Array.isArray(b.handovers) && b.handovers.length <= 20, 'invalid'); need(['cash', 'card'].includes(b.method) || !b.handovers.length, 'invalid');
    const files = b.files ?? [], amount = int(b.amount), aid = str(b.agent, 60); checkFiles(files); date(b.date); need(aid, 'agent');
    const saved = async () => { const p = await get('SELECT user_id,amount,agent_id FROM payments WHERE id=?', b.id); if (p) need(p.user_id === u.id && p.amount === amount && p.agent_id === aid, 'already_saved', 409); return !!p; };
    if (await saved()) return statusOf(b.id);
    const { row, orders } = await checkIn(u, b);
    await tx(async () => {
      if (await saved()) return;
      const reserved = await reservedFor(orders.map(o => o.id)); for (const o of orders) need(o.amount <= o.due - reserved(o.id), 'order_paid');
      await insertPayment(u, b.id, row, orders); await attach(u, b.id, files);
      await audit(u.id, 'payment', b.id, { amount, agent: row.agent_name });
      for (const h of b.handovers) await addHandover(u, { id: b.id, amount }, { ...h, date: row.date });
    });
    await pumpFor(15000); // normally MoySklad has answered by now, so the screen can show its document number
    return statusOf(b.id);
  },
  // Changes a payment here, and then the same payment in MoySklad. Everything is checked again, as for a new one.
  'POST payments/:id/edit': async (u, b, q, id) => {
    const old = await payment(u, id), files = b.files ?? []; checkFiles(files); need(typeof b.edit === 'string' && ID.test(b.edit), 'invalid');
    if (old.edit_id === b.edit) return statusOf(id); // the same request once more
    need(!old.cancelled_at, 'cancelled'); need(old.edits === b.v, 'changed', 409); need(!old.ms_gone, 'edit_gone', 409); need(['sent', 'error', 'practice'].includes(old.ms_status), 'busy', 409);
    need((old.method === 'adjust') === (b.method === 'adjust'), 'method'); // an adjustment never becomes money, nor the other way round
    const own = old.ms_id ? (await ms.payment(old.ms_id, old.out)).links : [], { row, orders } = await (old.out ? checkOut : checkIn)(u, b, own), word = l => l.map(o => `${o.name}: ${o.amount / 100}`).join(', ');
    await tx(async () => {
      const cur = await get('SELECT * FROM payments WHERE id=?', id); need(cur.edits === b.v && cur.ms_status === old.ms_status && !cur.cancelled_at, 'changed', 409);
      const given = (await get('SELECT COALESCE(SUM(amount),0) s FROM handovers WHERE payment_id=? AND cancelled_at IS NULL', id)).s; need(['cash', 'card'].includes(row.method) || !given, 'has_handovers'); need(given <= row.amount, 'below_handed');
      const reserved = await reservedFor(orders.map(o => o.id), id); for (const o of orders) need(o.amount <= o.due - reserved(o.id), old.out ? 'bill_paid' : 'order_paid');
      const every = await all('SELECT order_id id,name,amount,dropped FROM payment_orders WHERE payment_id=? ORDER BY n', id), before = every.filter(o => !o.dropped), keys = Object.keys(row), d = await changes(old, row, keys.filter(k => !['agent_id', 'org_id', 'office_id', 'party_id'].includes(k))) || {};
      if (word(before) !== word(orders)) d.orders = [word(before), word(orders)];
      if (files.length) { need((await get('SELECT COUNT(*) n FROM files WHERE payment_id=?', id)).n + files.length <= MAX_FILES, 'files'); await attach(u, id, files); d.files = [null, files.length]; }
      need(Object.keys(d).length, 'nochange');
      const sends = Object.keys(d).some(k => k !== 'files' && k !== 'holder'); // who has the USDT is not in MoySklad
      await run(`UPDATE payments SET ${keys.map(k => k + '=?')},edits=edits+1,edit_id=?${sends && !PR ? ",ms_status='queued',ms_edit=1,ms_attempts=0,ms_next=0,ms_error=NULL" : ''} WHERE id=?`, ...keys.map(k => row[k]), b.edit, id);
      // The links are replaced, not records of money: their old state stays in the history below.
      await run('UPDATE payment_orders SET amount=x.amount,name=x.name FROM unnest(?::text[],?::text[],?::bigint[]) x(id,name,amount) WHERE payment_id=? AND order_id=x.id', orders.map(o => o.id), orders.map(o => o.name), orders.map(o => o.amount), id);
      for (const o of orders) if (!every.some(x => x.id === o.id)) await run('INSERT INTO payment_orders(payment_id,order_id,name,amount) VALUES(?,?,?,?)', id, o.id, o.name, o.amount);
      await run('UPDATE payment_orders SET dropped=CASE WHEN order_id=ANY(?) THEN 0 ELSE 1 END WHERE payment_id=?', orders.map(o => o.id), id);
      await audit(u.id, 'edit', id, d);
    });
    await pumpFor(15000); return statusOf(id);
  },
  'GET payment': async (u, b, q) => (await showAll([await payment(u, q.get('id'))]))[0],
  // ---- money paid to counterparties, against our unpaid supplier invoices ----
  // Only counterparties with such an invoice, the largest debt first.
  'GET creditors': async () => {
    const by = new Map(), l = (await ms.bills()).filter(b => !b.foreign), reserved = await reservedFor(l.map(b => b.id));
    for (const b of l) {
      const due = b.due - reserved(b.id); if (due <= 0) continue;
      const a = by.get(b.agent) || { id: b.agent, name: b.agentName, due: 0, count: 0 }; a.due += due; a.count++; by.set(b.agent, a);
    }
    return { agents: [...by.values()].sort((a, b) => b.due - a.due) };
  },
  'GET bills': async (u, b, q) => {
    const agent = str(q.get('agent'), 60); need(agent, 'creditor');
    const { old, own, more } = await editing(u, q), [l, balance] = await Promise.all([ms.bills(agent), ms.owed(agent).catch(() => null)]), ok = l.filter(x => !x.foreign); // the overall balance is only extra information
    for (const id of more) if (!ok.some(x => x.id === id)) { const x = await ms.bill(id); if (x.agent === agent) ok.unshift(x); }
    const reserved = await reservedFor(ok.map(x => x.id), old?.id); for (const x of ok) x.due += own.find(k => k.id === x.id)?.amount || 0;
    return { hidden: l.length - ok.length, balance, bills: ok.map(x => ({ id: x.id, name: x.name, date: x.date, order: x.order, sum: x.sum, due: x.due - reserved(x.id) })).filter(x => x.due > 0) };
  },
  'POST payouts': async (u, b) => { ownOnly(u);
    need(ID.test(b.id), 'invalid'); const amount = int(b.amount), aid = str(b.agent, 60), files = b.files ?? []; checkFiles(files);
    const saved = async () => { const p = await get('SELECT user_id,out,amount,agent_id FROM payments WHERE id=?', b.id); if (p) need(p.user_id === u.id && p.out && p.amount === amount && p.agent_id === aid, 'already_saved', 409); return !!p; };
    if (await saved()) return statusOf(b.id);
    const { row, orders } = await checkOut(u, b);
    await tx(async () => {
      if (await saved()) return;
      const reserved = await reservedFor(orders.map(i => i.id)); for (const i of orders) need(i.amount <= i.due - reserved(i.id), 'bill_paid');
      await insertPayment(u, b.id, row, orders); await attach(u, b.id, files); await audit(u.id, 'payout', b.id, { amount, agent: row.agent_name });
    });
    await pumpFor(15000); return statusOf(b.id);
  },
  'GET payments': async (u, b, q) => {
    const s = str(q.get('q'), 100).toLowerCase(), month = /^\d{4}-\d\d$/.test(q.get('month') || '') ? q.get('month') : '', limit = Math.min(500, Number(q.get('limit')) || 50);
    let l = await all('SELECT * FROM payments WHERE cancelled_at IS NULL AND practice=? AND ' + mine(u) + ' AND date LIKE ?' + (q.get('gone') ? ' AND ' + GONE : q.get('kind') === 'adjust' ? " AND method='adjust'" : " AND method<>'adjust'") + ' ORDER BY date DESC, created_at DESC', PR, month + '%');
    // How much of each payment was handed over. Only cash and Alex's card can be; `open` is what is still with Alex.
    const given = new Map((await all('SELECT payment_id id, SUM(amount) s FROM handovers WHERE cancelled_at IS NULL GROUP BY payment_id')).map(x => [x.id, x.s])), own = p => !p.out && ['cash', 'card'].includes(p.method), left = p => own(p) ? p.amount - (given.get(p.id) || 0) : 0;
    const hand = q.get('hand'); if (hand === 'open') l = l.filter(p => left(p) > 0); else if (hand === 'done') l = l.filter(p => own(p) && !left(p));
    if (s) { const more = new Map((await showAll(l)).map(x => [x.id, x])); l = l.filter(p => [p.agent_name, p.note, p.provider, p.account, p.bank, p.holder, p.ms_name, p.amount / 100, ...more.get(p.id).orders.map(o => o.name), ...more.get(p.id).handovers.map(h => h.party)].join(' ').toLowerCase().includes(s)); }
    const sum = fn => l.reduce((n, p) => n + fn(p), 0);
    return { total: l.length, amount: sum(p => p.amount), received: sum(p => p.out ? 0 : p.amount), handed: sum(p => given.get(p.id) || 0), open: sum(left), payments: await showAll(l.slice(0, limit)) };
  },
  'POST payments/:id/handovers': (u, b, q, id) => tx(async () => { const p = await payment(u, id); need(!p.cancelled_at, 'cancelled'); need(['cash', 'card'].includes(p.method) && !p.out, 'invalid'); await addHandover(u, p, b); }),
  'POST handovers/:id/edit': (u, b, q, id) => tx(async () => {
    const { h, p } = await handover(u, id); need(h.edits === b.v, 'changed', 409); const row = { party_id: await party(b), amount: int(b.amount), date: date(b.date), note: str(b.note) };
    const others = (await get('SELECT COALESCE(SUM(amount),0) s FROM handovers WHERE payment_id=? AND id<>? AND cancelled_at IS NULL', p.id, id)).s; need(others + row.amount <= p.amount, 'over_payment');
    const d = await changes(h, row, Object.keys(row)); need(d, 'nochange'); await run('UPDATE handovers SET party_id=?,amount=?,date=?,note=?,edits=edits+1 WHERE id=?', row.party_id, row.amount, row.date, row.note, id); await audit(u.id, 'edit', id, d);
  }),
  'POST handovers/:id/remove': (u, b, q, id) => tx(async () => { await handover(u, id); await run('UPDATE handovers SET cancelled_at=? WHERE id=?', now(), id); await audit(u.id, 'removed', id); }),
  'GET handover': async (u, b, q) => { const { h, p } = await handover(u, q.get('id')); return { ...h, v: h.edits, paid: p.amount, agent: p.agent_name }; },
  'POST payments/:id/retry': async (u, b, q, id) => {
    await payment(u, id); await run("UPDATE payments SET ms_status='queued',ms_next=0 WHERE id=? AND ms_status='error' AND cancelled_at IS NULL", id);
    await run("UPDATE files SET ms_status='queued',ms_next=0 WHERE payment_id=? AND ms_status='error'", id);
    await audit(u.id, 'retry', id); await pumpFor(15000); return statusOf(id);
  },
  // For a payment that MoySklad refused, or that was deleted there. MoySklad is asked once more, so a payment that exists is never dropped here.
  // It leaves the lists and balances together with its handovers, but stays in the database, marked as removed.
  'POST payments/:id/remove': async (u, b, q, id) => {
    const p = await payment(u, id); need(!p.cancelled_at, 'cancelled');
    if (['sent', 'error'].includes(p.ms_status) && p.ms_id) {
      const gone = (await ms.gone([p.ms_id], p.out))[0]; if (gone?.why !== 'deleted') { checkGone(); throw new Bad('not_deleted', 409); }
      need((await run("UPDATE payments SET cancelled_at=?,ms_status='cancelled' WHERE id=? AND ms_status IN('sent','error') AND cancelled_at IS NULL", now(), id)).changes, 'cancelled', 409); return await audit(u.id, 'remove_deleted', id, { amount: p.amount, ms_name: p.ms_name });
    }
    need(p.ms_status === 'error', 'not_refused', 409); need(!await ms.findPayment(id, p.out), 'not_refused', 409);
    need((await run("UPDATE payments SET cancelled_at=?,ms_status='cancelled' WHERE id=? AND ms_status='error'", now(), id)).changes, 'not_refused', 409); await audit(u.id, 'remove', id);
  },
  // ---- expenses: kept only here, never sent to MoySklad; they come off Alex's cash or card ----
  'GET expenses': async (u, b, q) => {
    const month = /^\d{4}-\d\d$/.test(q.get('month') || '') ? q.get('month') : '', limit = Math.min(500, Number(q.get('limit')) || 50);
    const l = await all(`SELECT id,date,method,amount,what,edits v FROM expenses WHERE practice=? AND ${mine(u)} AND cancelled_at IS NULL AND date LIKE ? ORDER BY date DESC, created_at DESC`, PR, month + '%');
    const of = m => l.reduce((n, x) => n + (x.method === m ? x.amount : 0), 0);
    return { total: l.length, cash: of('cash'), card: of('card'), expenses: l.slice(0, limit) };
  },
  'POST expenses': async (u, b) => { ownOnly(u);
    need(ID.test(b.id), 'invalid'); need(['cash', 'card'].includes(b.method), 'source');
    const amount = int(b.amount), day = date(b.date), what = str(b.what, 200); need(what.length >= 2, 'what');
    await tx(async () => {
      const old = await get('SELECT * FROM expenses WHERE id=?', b.id);
      if (old) return need(old.user_id === u.id && old.amount === amount && old.method === b.method && old.date === day && old.what === what, 'already_saved', 409);
      await run('INSERT INTO expenses(id,practice,user_id,date,method,amount,what,created_at) VALUES(?,?,?,?,?,?,?,?)', b.id, PR, u.id, day, b.method, amount, what, now()); await audit(u.id, 'expense', b.id, { amount, what });
    });
  },
  'GET expense': async (u, b, q) => { const x = await get(`SELECT id,date,method,amount,what,edits v FROM expenses WHERE id=? AND practice=? AND ${mine(u)} AND cancelled_at IS NULL`, q.get('id'), PR); need(x, 'not_found', 404); return x; },
  'POST expenses/:id/edit': (u, b, q, id) => tx(async () => {
    const old = await ROUTES['GET expense'](u, b, new URLSearchParams({ id })); need(old.v === b.v, 'changed', 409); need(['cash', 'card'].includes(b.method), 'source'); const row = { date: date(b.date), method: b.method, amount: int(b.amount), what: str(b.what, 200) }; need(row.what.length >= 2, 'what');
    const d = await changes(old, row, Object.keys(row)); need(d, 'nochange'); await run('UPDATE expenses SET date=?,method=?,amount=?,what=?,edits=edits+1 WHERE id=?', row.date, row.method, row.amount, row.what, id); await audit(u.id, 'edit', id, d);
  }),
  // A removed expense is only marked, so the record of it stays in the database.
  'POST expenses/:id/remove': (u, b, q, id) => tx(async () => {
    need((await run(`UPDATE expenses SET cancelled_at=? WHERE id=? AND practice=? AND ${mine(u)} AND cancelled_at IS NULL`, now(), id, PR)).changes, 'not_found', 404); await audit(u.id, 'expense_removed', id);
  }),
  'GET balances': async who => {
    const u = await cashier(who); // an admin sees here what Alex sees
    // Only Alex's own money. What went to somebody else's card is not with Alex, so it is not counted here.
    const [pays, spends, hands, people, usdt, moves] = await Promise.all([
      all('SELECT method,out,SUM(amount) s FROM payments WHERE practice=? AND user_id=? AND cancelled_at IS NULL GROUP BY method,out', PR, u.id),
      all('SELECT method,SUM(amount) s FROM expenses WHERE practice=? AND user_id=? AND cancelled_at IS NULL GROUP BY method', PR, u.id),
      all('SELECT p.method,SUM(h.amount) s FROM handovers h JOIN payments p ON p.id=h.payment_id WHERE p.practice=? AND p.user_id=? AND p.cancelled_at IS NULL AND h.cancelled_at IS NULL GROUP BY p.method', PR, u.id),
      all(`SELECT x.name, SUM(h.amount) amount FROM handovers h JOIN payments p ON p.id=h.payment_id JOIN parties x ON x.id=h.party_id
        WHERE p.practice=? AND p.user_id=? AND p.cancelled_at IS NULL AND h.cancelled_at IS NULL GROUP BY x.id ORDER BY amount DESC`, PR, u.id),
      all(`SELECT holder name, SUM(CASE out WHEN 0 THEN usdt ELSE 0 END) received, SUM(CASE out WHEN 0 THEN amount ELSE 0 END) rub, SUM(CASE out WHEN 1 THEN usdt ELSE 0 END) paid
        FROM payments WHERE method='usdt' AND practice=? AND user_id=? AND cancelled_at IS NULL GROUP BY holder ORDER BY received DESC`, PR, u.id).then(l => l.map(x => ({ ...x, held: x.received - x.paid }))),
      // What Mustafa corrected on Alex's own accounts, or moved out of his wallet.
      all(`SELECT x.purse, m.date, m.kind, m.note, m.created_at, CASE WHEN m.to_id=x.id THEN m.to_amount ELSE -m.amount END amount FROM moves m JOIN parties x ON x.purse IS NOT NULL AND (x.id=m.from_id OR (x.id=m.to_id AND m.keeps=1)) WHERE m.practice=? AND m.cancelled_at IS NULL ORDER BY m.date DESC, m.created_at DESC`, PR)]);
    const fixed = purse => moves.filter(x => x.purse === purse).reduce((n, x) => n + x.amount, 0);
    if (fixed('usdt') || moves.some(x => x.purse === 'usdt')) { let w = usdt.find(x => x.name === WALLET); if (!w) usdt.push(w = { name: WALLET, received: 0, rub: 0, paid: 0, held: 0 }); w.fixed = fixed('usdt'); w.held += w.fixed; }
    const of = (l, method, out) => l.find(x => x.method === method && (out === undefined || x.out === out))?.s || 0;
    const purses = ['cash', 'card'].map(method => {
      const received = of(pays, method, 0), paid = of(pays, method, 1), spent = of(spends, method), handed = of(hands, method);
      return { method, received, handed, paid, spent, fixed: fixed(method), held: received - handed - paid - spent + fixed(method) };
    });
    return { purses, usdt, people, moves };
  },
};
const admin = books({ db, ms, PR, need, int, str, date, ID, now, audit, changes, party: (v, role) => party(v, role, true) });
const routesOf = (o, only) => Object.entries(o).map(([k, fn]) => { const [method, path] = k.split(' '); return { method, only, re: new RegExp('^' + path.replace(':id', '([\\w-]+)') + '$'), fn }; });
const routes = [...routesOf(ROUTES), ...routesOf(admin.ROUTES, 'admin')];

// ---- web server ----
const FILES = { '/': ['index.html', 'text/html'], '/app.css': ['app.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'], ...Object.fromEntries(['app', 'admin', 'account', 'entry', 'i18n'].map(x => [`/${x}.js`, [x + '.js', 'text/javascript']])) };
// The page is read once at the start, so an update never mixes a new page with a server that is still the old one.
const PAGE = Object.fromEntries(Object.entries(FILES).map(([path, [file, type]]) => [path, { type, text: readFileSync(join(HERE, 'public', file), 'utf8') }]));
const HEADERS = { 'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
// The cookie needs HTTPS everywhere except on this computer itself.
const cookie = (req, v, age) => `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${LOCAL.test(req.headers.host || '') ? '' : '; Secure'}`;
const tries = new Map();

async function login(req, body) {
  const name = str(body.login, 40).toLowerCase(), t = Date.now(), local = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress);
  const ip = (local && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress, keys = ['l:' + name + '|' + ip, 'i:' + ip];
  if (tries.size > 1e4) tries.clear();
  keys.forEach((k, i) => { const l = (tries.get(k) || []).filter(x => t - x < 9e5); tries.set(k, l); need(l.length < (i ? 40 : 8), 'too_many', 429); });
  keys.forEach(k => tries.get(k).push(t)); // counted before the check, so many tries at once don't slip through
  const u = await get('SELECT * FROM users WHERE login=? AND active=1', name), ok = checkPw(str(body.password, 200), u?.hash || DUMMY);
  if (!u || !ok) throw new Bad('bad_login', 401);
  tries.delete(keys[0]); const byIp = tries.get(keys[1]); byIp?.splice(byIp.indexOf(t), 1);
  const s = randomBytes(32).toString('base64url');
  await run('DELETE FROM sessions WHERE expires<?', t); await run('INSERT INTO sessions VALUES(?,?,?)', sha(s), u.id, t + 30 * 864e5); await audit(u.id, 'login');
  return s;
}
const sameSite = req => { if (req.headers.origin) need(URL.canParse(req.headers.origin) && new URL(req.headers.origin).host === req.headers.host, 'invalid', 403); };
async function readAll(req, max, code = 'invalid') { let size = 0; const parts = []; for await (const x of req) { size += x.length; need(size <= max, code, 413); parts.push(x); } return Buffer.concat(parts); }
async function readBody(req) {
  need((req.headers['content-type'] || '').startsWith('application/json'), 'invalid', 415);
  sameSite(req); const bytes = await readAll(req, 1e5);
  let j; try { j = JSON.parse(bytes.toString() || '{}'); } catch { throw new Bad('invalid'); }
  need(j && typeof j === 'object' && !Array.isArray(j), 'invalid'); return j;
}
async function handle(req, res) {
  const send = (status, body, extra = {}) => { res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(typeof body === 'string' ? body : JSON.stringify(body ?? {})); };
  try {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) {
      const f = Object.hasOwn(PAGE, url.pathname) && req.method === 'GET' && PAGE[url.pathname]; need(f, 'not_found', 404);
      return send(200, f.text, { 'Content-Type': f.type + '; charset=utf-8' });
    }
    need(['GET', 'POST'].includes(req.method), 'invalid', 405);
    const path = url.pathname.slice(5), upload = path === 'files' && req.method === 'POST', body = req.method === 'POST' && !upload ? await readBody(req) : {};
    if (path === 'login' && req.method === 'POST') return send(200, {}, { 'Set-Cookie': cookie(req, await login(req, body), 30 * 86400) });
    const sess = sha(/(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1] || '');
    const u = await openUser(req) || await get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1', sess, Date.now());
    need(u, 'signed_out', 401); used(req);
    if (path === 'logout' && req.method === 'POST') { await run('DELETE FROM sessions WHERE token=?', sess); return send(200, {}, { 'Set-Cookie': cookie(req, '', 0) }); }
    if (upload) return send(200, await saveFile(u, req, url.searchParams));
    if ((path === 'report' || path === 'statement.xlsx' && u.role === 'admin') && req.method === 'GET') {
      const x = await (path === 'report' ? excel(await cashier(u), url.searchParams) : admin.file(u, url.searchParams)); res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${x.name}"` }); return res.end(x.bytes);
    }
    const file = req.method === 'GET' && /^files\/([\w-]+)$/.exec(path);
    if (file) {
      const f = await get('SELECT f.name,f.type,d.bytes FROM files f JOIN file_data d ON d.file_id=f.id WHERE f.id=? AND (f.user_id=? OR ?)', file[1], u.id, u.role === 'admin'); need(f, 'not_found', 404);
      res.writeHead(200, { ...HEADERS, 'Content-Type': f.type, 'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(f.name) }); return res.end(f.bytes);
    }
    for (const r of routes) { const m = r.method === req.method && (!r.only || r.only === u.role) && r.re.exec(path); if (m) return send(200, await r.fn(u, body, url.searchParams, m[1])); }
    throw new Bad('not_found', 404);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (e instanceof Bad) return send(e.status, { error: e.code });
    if (e instanceof MsError) return send(502, { error: [401, 403].includes(e.status) ? 'ms_denied' : e.retry ? 'ms_down' : 'ms_other', detail: e.message.slice(0, 300) });
    if (e instanceof DbError) { console.error(e.message); return send(503, { error: e.code }); }
    console.error(e); send(500, { error: 'server' });
  }
}
// Work in the background happens only around the time somebody uses the app. Otherwise the database is left asleep.
let lastUse = 0, changed = true, copying = null;
const CHECK = (Number(E.CHECK_SECONDS) || 300) * 1000, inUse = () => Date.now() - lastUse < 6e5;
function used(req) { lastUse = Date.now(); if (req.method === 'POST') changed = true; if (Date.now() - checked >= CHECK) checkGone(); }
const copy = () => copying ||= (async () => { try { if (!changed) return; changed = false; await backup(db, DATA); await tidy(); } catch (e) { changed = true; console.error('The copy on this computer was not made:', e.message); } finally { copying = null; } })();
const server = http.createServer(handle);
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${E.PORT || 8080} is already in use. Change PORT in .env.` : e); process.exit(1); });
server.listen(Number(E.PORT || 8080), HOST, () => {
  const url = `http://localhost:${server.address().port}`;
  console.log(`Platina payments: ${url} (${ms.live ? 'MoySklad token set, LIVE' : 'practice mode'}${OPEN ? ', no login, this computer only' : ''})`);
  console.log(`Database: ${db.host}`);
  if (process.argv.includes('--open') && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' }).on('error', () => {});
});
pump(); checkGone(); copy();
setInterval(() => { if (inUse()) checkGone(); }, CHECK).unref(); setInterval(copy, 9e5).unref();
// Closing waits for what is being saved or sent, and makes a last copy.
let closing = false;
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, async () => {
  if (closing) return; closing = true; setTimeout(() => process.exit(0), 25000).unref();
  server.close(); server.closeIdleConnections(); await pumping; clearTimeout(alarm); await copying; await copy(); await db.close().catch(() => {}); process.exit(0);
});
