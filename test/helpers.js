import http from 'node:http'; import { spawn, execFileSync } from 'node:child_process'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { randomUUID as id } from 'node:crypto';
import pg from 'pg';
const SRV = join(import.meta.dirname, '..', 'server.js');
export { id };
export const AG = id(), AG2 = id(), ORG = id(), ORG2 = id(), NEW = id(), OLD = id(), DONE = id(), VOID = id(), USD = id(), OTHER = id();
export const INV = id(), BERLIN = id(), EMP = id(), DICT = id(), FIELD = id(), STATE = id(), GROUP = id();
export const VIRT = id();
const CANC = id(), WORK = id();
// Supplier invoices: two of one supplier, one paid, one in dollars, one un-posted, one of another company.
export const SUP = id(), BILL = id(), BILL2 = id(), BPAID = id(), BUSD = id(), BVOID = id(), BORG2 = id(), COST = id();

// A stand-in for MoySklad. It stores payments and counts them on the linked orders, like the real one.
export function fake() {
  const s = { docs: [], outs: [], owed: 90000, posts: 0, gets: [], mode: 'ok', files: [], invoice: 60000, orgs: [{ id: ORG, name: 'Platina' }] };
  const seed = [[NEW, 'SO-2', '2026-12-10', 100000, 0, WORK, ORG], [OLD, 'SO-1', '2026-11-01', 100000, 30000, WORK, ORG], [DONE, 'SO-0', '2026-10-01', 5000, 5000, WORK, ORG], [VOID, 'SO-V', '2026-10-02', 5000, 0, CANC, ORG], [USD, 'SO-U', '2026-10-03', 5000, 0, WORK, ORG], [OTHER, 'SO-3', '2026-12-11', 7000, 0, WORK, ORG2]];
  const srv = http.createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c;
    const u = new URL(q.url, 'http://x'), p = u.pathname, out = (c, o) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); }, last = p.split('/').pop();
    if (q.headers.authorization !== 'Bearer tok') return out(401, { errors: [{ error: 'auth' }] });
    if (s.mode === 'down') return out(503, {});
    if (q.method === 'GET') s.gets.push(u);
    const meta = (t, i) => ({ meta: { href: `http://127.0.0.1:${srv.address().port}/entity/${t}/${i}` } });
    const linked = o => s.docs.filter(d => !d.deleted && d.applicable !== false).flatMap(d => d.operations || []).filter(x => x.meta.href.endsWith(o)).reduce((n, x) => n + x.linkedSum, 0);
    const orders = seed.map(([i, name, d, sum, paid, st, org]) => ({ id: i, name, moment: d + ' 10:00:00.000', sum, payedSum: paid + linked(i) + (i === NEW ? linked(INV) : 0), invoicesOut: i === NEW && s.invoice ? [meta('invoiceout', INV)] : undefined, state: meta('customerorder/metadata/states', st), agent: meta('counterparty', AG), organization: meta('organization', org), applicable: true, rate: i === USD ? { value: 90 } : {} }));
    const invoice = { id: INV, name: 'INV-2', moment: '2026-12-11 10:00:00.000', sum: s.invoice, payedSum: linked(INV), agent: meta('counterparty', AG), customerOrder: meta('customerorder', NEW), applicable: true };
    const people = [{ id: AG, name: 'ООО Клиент' }, { id: AG2, name: 'Other' }, { id: SUP, name: 'Поставщик' }];
    const kind = p.startsWith('/entity/paymentout') ? 'paymentout' : 'paymentin', doc = '/entity/' + kind, docs = kind === 'paymentout' ? s.outs : s.docs;
    const settled = i => s.outs.filter(d => !d.deleted).flatMap(d => d.operations || []).filter(x => x.meta.href.endsWith(i)).reduce((n, x) => n + x.linkedSum, 0);
    const bills = [[BILL2, 'V-2', '2026-12-05', 80000, 0, ORG], [BILL, 'V-1', '2026-11-05', 50000, 20000, ORG], [BPAID, 'V-0', '2026-10-05', 5000, 5000, ORG], [BUSD, 'V-U', '2026-10-06', 5000, 0, ORG], [BVOID, 'V-X', '2026-10-07', 5000, 0, ORG], [BORG2, 'V-3', '2026-12-06', 1000, 0, ORG2]].map(([i, name, d, sum, paid, org]) => ({ id: i, name, moment: d + ' 10:00:00.000', sum, payedSum: paid + settled(i), agent: { ...meta('counterparty', SUP), name: 'Поставщик' }, purchaseOrder: { ...meta('purchaseorder', i), name: 'PO-' + name }, organization: meta('organization', org), applicable: i !== BVOID, rate: i === BUSD ? { value: 90 } : {} }));
    if (p === '/entity/invoicein') { const f = u.searchParams.get('filter'); return out(200, { rows: !f || f.endsWith(SUP) ? bills : [] }); }
    if (p.startsWith('/entity/invoicein/')) { const i = bills.find(x => x.id === last); return i ? out(200, i) : out(404, {}); }
    if (p === '/entity/expenseitem') return out(200, { rows: [{ id: id(), name: 'Аренда' }, { id: COST, name: 'Закупка товаров' }] });
    if (p.startsWith('/report/counterparty/')) return s.owed === null ? out(500, {}) : out(200, { balance: s.owed });
    if (p === '/entity/paymentout/metadata') return out(200, {});
    if (p === '/entity/counterparty') return out(200, { rows: people });
    if (p.startsWith('/entity/counterparty/')) { const a = people.find(x => x.id === last); return a ? out(200, a) : out(404, { errors: [{ error: 'none' }] }); }
    if (p === '/entity/organization') return out(200, { rows: s.orgs });
    if (p === '/entity/customerorder/metadata') return out(200, { states: [{ id: WORK, name: 'В работе' }, { id: CANC, name: 'Отменён' }] });
    if (p === '/entity/invoiceout') return out(200, { rows: s.invoice && u.searchParams.get('filter').endsWith(AG) ? [invoice] : [] });
    if (p === '/entity/invoiceout/' + INV) return out(200, invoice);
    if (p === '/entity/paymentin/metadata') return out(200, { states: [{ id: DICT, name: 'INVOICED', ...meta('paymentin/metadata/states', DICT) }, { id: STATE, name: 'RECEIVED', ...meta('paymentin/metadata/states', STATE) }] });
    if (p === doc + '/metadata/attributes') return out(200, { rows: [{ id: FIELD, name: 'Select Office', type: 'customentity', required: true, customEntityMeta: { href: `http://x/entity/customentity/${DICT}/metadata` } }, ...(s.noVirtual ? [] : [{ id: VIRT, name: 'Virtual Adjustment Payment', type: 'boolean', required: false }])] });
    if (p === '/entity/customentity/' + DICT) return out(200, { rows: [{ id: BERLIN, name: 'Berlin Office' }] });
    if (p === '/entity/employee/' + EMP) return out(200, { id: EMP, group: meta('group', GROUP) });
    if (p === '/entity/customerorder') return out(200, { rows: u.searchParams.get('filter').endsWith(AG) ? orders : [] });
    if (p.startsWith('/entity/customerorder/')) { const o = orders.find(x => x.id === last); return o ? out(200, o) : out(404, {}); }
    if (p === doc && q.method === 'GET' && u.searchParams.get('filter').startsWith('moment>=')) return out(200, { rows: docs.filter(d => !d.deleted && d.moment >= u.searchParams.get('filter').slice(8)).map(d => ({ ...d, agent: { ...d.agent, name: people.find(x => d.agent.meta.href.endsWith(x.id))?.name }, owner: d.owner && { ...d.owner, name: d.ownerName || 'Alex B.' } })) });
    if (p === doc && q.method === 'GET') { if (u.searchParams.get('filter').startsWith('id=')) { const l = u.searchParams.get('filter').split(';').map(x => x.slice(3)); return out(200, { rows: docs.filter(d => l.includes(d.id) && !d.deleted && !d.unlisted) }); } if (u.searchParams.get('filter').startsWith('agent=')) return out(200, { rows: docs.filter(d => d.agent.meta.href.endsWith(u.searchParams.get('filter').split(';')[0].split('/').pop())) }); const k = u.searchParams.get('filter').slice(7); return out(200, { rows: docs.filter(d => d.syncId === k) }); }
    const att = (q.method === "POST" ? /^\/entity\/payment(?:in|out)\/([\w-]+)\/files\/batch$/ : /^\/entity\/payment(?:in|out)\/([\w-]+)\/files$/).exec(p);
    if (att) {
      if (q.method === 'GET') return out(200, { rows: s.files.filter(f => f.doc === att[1]) });
      if (s.files.refuse) return out(413, { errors: [{ error: 'Файл слишком большой' }] });
      for (const f of JSON.parse(b)) s.files.push({ doc: att[1], ...f }); if (s.files.lost) { s.files.lost = false; return r.destroy(); } return out(200, []);
    }
    if (q.method === 'PUT' && p.startsWith(doc + '/')) { s.puts = (s.puts || 0) + 1; const d = docs.find(x => x.id === last); if (!d) return out(404, {}); if (s.mode === 'refuse') return out(412, { errors: [{ error: 'Нельзя изменить' }] }); Object.assign(d, JSON.parse(b)); if (s.mode === 'lost') { s.mode = 'ok'; return r.destroy(); } return out(200, d); }
    if (p === doc) {
      s.posts++; if (s.mode === 'refuse') return out(412, { errors: [{ error: 'Не хватает прав' }] });
      const d = { id: id(), name: '000' + s.posts, ...JSON.parse(b) }; docs.push(d);
      if (s.mode === 'lost') { s.mode = 'ok'; return r.destroy(); }
      return out(200, d);
    }
    if (p.startsWith(doc + '/')) { const d = docs.find(x => x.id === last); return d ? out(200, d) : out(404, { errors: [{ error: 'none' }] }); }
    out(404, {});
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ s, url: 'http://127.0.0.1:' + srv.address().port, stop() { srv.close(); srv.closeAllConnections(); } })));
}
// Every test gets its own database on the PostgreSQL that test/run.js starts on this computer. The project's .env is never read.
const SERVER = process.env.TEST_DATABASE_URL; if (!/^postgresql:\/\/[^@]+@127\.0\.0\.1:/.test(SERVER || '')) throw new Error('Run the tests with: npm test');
export const connect = async url => { const c = new pg.Client(url); await c.connect(); return c; };
export async function newDb() { const c = await connect(SERVER), name = 't' + id().replaceAll('-', ''); await c.query('CREATE DATABASE ' + name); await c.end(); const u = new URL(SERVER); u.pathname = '/' + name; return u.href; }
export const temp = () => mkdtempSync(join(tmpdir(), 'pp-'));
// With NO_LOGIN no people are added, so it can also open a database that is already in use.
export async function start(t, env = {}) {
  const e = { ...process.env, NO_ENV_FILE: '1', MOYSKLAD_TOKEN: '', NO_LOGIN: '', HOST: '', MOYSKLAD_OFFICE: 'Berlin Office', MOYSKLAD_OWNERS: 'alex:' + EMP, DATA_DIR: temp(), PORT: '0', DATABASE_URL: env.DATABASE_URL || await newDb(), ...env };
  const add = (l, n, how = 'adduser') => /Password: (\S+)/.exec(execFileSync(process.execPath, [SRV, how, l, n], { env: e }).toString())[1], pw = env.NO_LOGIN ? {} : { alex: add('alex', 'Alex'), bob: add('bob', 'Bob'), ...(env.ADMIN && { mus: add('mus', 'Mustafa', 'addadmin') }) };
  const p = spawn(process.execPath, [SRV], { env: e, stdio: ['ignore', 'pipe', 'inherit'] }); t.after(() => p.kill());
  const port = await new Promise((ok, no) => { p.stdout.on('data', d => { const m = /localhost:(\d+)/.exec(d); if (m) ok(m[1]); }); p.on('exit', c => no(new Error('server stopped, code ' + c))); });
  const base = `http://127.0.0.1:${port}`;
  const as = async (l, w = pw[l]) => {
    const headers = { 'Content-Type': 'application/json' }, r = await fetch(base + '/api/login', { method: 'POST', headers, body: JSON.stringify({ login: l, password: w }) }), c = r.headers.get('set-cookie')?.split(';')[0] || '';
    const f = async (path, body) => { const x = await fetch(`${base}/api/${path}`, { headers: { ...headers, cookie: c }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }); return { s: x.status, j: await x.json() }; };
    f.status = r.status; f.put = async (fid, bytes, type, name = 'x.png') => { const x = await fetch(`${base}/api/files?` + new URLSearchParams({ id: fid, name }), { method: 'POST', headers: { cookie: c, 'Content-Type': type }, body: bytes }); return { s: x.status, j: await x.json() }; };
    f.raw = path => fetch(`${base}/api/${path}`, { headers: { cookie: c } }); return f;
  };
  return { as, base, pw, env: e, p };
}
export async function live(t, env) { const m = await fake(); t.after(m.stop); return { m: m.s, ...await start(t, { MOYSKLAD_TOKEN: 'tok', MOYSKLAD_URL: m.url, ...env }) }; }
export const until = async f => { for (let i = 0; i < 200; i++) { const r = await f(); if (r) return r; await new Promise(r => setTimeout(r, 100)); } throw new Error('timed out'); };
export const pay = (o = {}) => ({ id: id(), date: '2026-12-20', method: 'cash', amount: 10000, agent: AG, office: BERLIN, note: '', orders: [{ id: OLD, amount: 10000 }], handovers: [], ...o });
