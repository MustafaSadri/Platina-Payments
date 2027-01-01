// Copies of the whole database on this computer and putting one back.
import { mkdirSync, readdirSync, unlinkSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { PEOPLE } from './db.js';

// In this order each table comes after the ones it refers to. Sessions are left out: people simply sign in again.
const TABLES = { users: 'id', agents: 'id', parties: 'id', payments: 'id', payment_orders: 'n', handovers: 'n', expenses: 'id', moves: 'n', files: 'n', audit: 'id' };
const names = Object.keys(TABLES), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const DAY = /^\d{4}-\d\d-\d\d\.json\.gz$/;

const readCopy = file => JSON.parse(gunzipSync(readFileSync(file)).toString());
const newest = dir => { const f = existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')).filter(x => DAY.test(x)).sort().pop() : null; return f && join(dir, 'backups', f); };
const countOf = c => c.tables.payments.length + c.tables.expenses.length + (c.tables.moves?.length || 0);
export const newestCopy = dir => { const file = newest(dir); return file ? { file, count: countOf(readCopy(file)) } : null; };

// One file a day, refreshed during the day; the newest 30 stay. Every proof is copied once, to data/proofs.
export async function backup(db, dir) {
  for (const d of ['backups', 'proofs']) mkdirSync(join(dir, d), { recursive: true });
  const tables = {};
  await db.tx(async () => { for (const t of names) tables[t] = await db.all(`SELECT * FROM ${t} ORDER BY ${TABLES[t]}`); });
  const copy = { at: new Date().toISOString(), tables }, last = newestCopy(dir), folder = join(dir, 'backups');
  // Records are never deleted, so fewer than before means something is wrong. The fuller copy is then never overwritten.
  const fewer = last && countOf(copy) < last.count, file = join(folder, (fewer ? copy.at.replace(/[:.]/g, '-') + '-fewer' : copy.at.slice(0, 10)) + '.json.gz');
  const write = (f, b) => { writeFileSync(f + '.part', b, { flush: true }); renameSync(f + '.part', f); }; // never half a file
  write(file, gzipSync(JSON.stringify(copy)));
  for (const f of tables.files) if (!existsSync(join(dir, 'proofs', f.id))) { const x = await db.get('SELECT bytes FROM file_data WHERE file_id=?', f.id); if (x) write(join(dir, 'proofs', f.id), x.bytes); }
  if (fewer) console.error(`WARNING: the database has fewer records than the copy ${last.file}. That copy was kept.`);
  else readdirSync(folder).filter(f => DAY.test(f)).sort().slice(0, -30).forEach(f => unlinkSync(join(folder, f)));
  return file;
}

// Puts everything into an empty database, then reads all of it back and compares. The smallest difference undoes the whole thing.
async function load(db, tables, dir) {
  for (const t of ['payments', 'expenses', 'handovers', 'moves', 'files']) if (await db.get(`SELECT 1 FROM ${t} LIMIT 1`)) throw new Error('The database is not empty, so nothing was changed.');
  for (const t of ['sessions', 'users', 'agents', 'parties']) await db.run(`DELETE FROM ${t}`);
  const missing = [];
  for (const t of names) {
    let rows = tables[t]; if (!rows?.length) continue;
    if (t === 'audit') rows = rows.map(({ id, ...r }) => r); // numbered again, as the app may have noted something already
    const cols = Object.keys(rows[0]), real = (await db.all("SELECT column_name c FROM information_schema.columns WHERE table_schema='public' AND table_name=?", t)).map(x => x.c), extra = cols.filter(c => !real.includes(c));
    if (extra.length) throw new Error(`This version of the app does not know ${t}: ${extra}. Update the app first.`);
    const start = t === 'audit' ? (await db.get('SELECT COALESCE(MAX(id),0) n FROM audit')).n : 0;
    for (let i = 0; i < rows.length; i += 1000) await db.run(`INSERT INTO ${t}(${cols}) SELECT ${cols} FROM json_populate_recordset(NULL::${t}, ?::json)`, JSON.stringify(rows.slice(i, i + 1000)));
    const back = await db.all(`SELECT ${cols} FROM ${t} ${t === 'audit' ? 'WHERE id>' + start : ''} ORDER BY ${TABLES[t]}`), key = r => r[TABLES[t]] ?? '', order = l => t === 'audit' ? l : [...l].sort((a, b) => key(a) < key(b) ? -1 : 1);
    if (!same(order(back), order(rows))) throw new Error(`Table ${t} did not arrive exactly as it was. Nothing was changed.`);
    const auto = await db.get('SELECT column_name c FROM information_schema.columns WHERE table_schema=\'public\' AND table_name=? AND is_identity=\'YES\'', t);
    if (auto) await db.exec(`SELECT setval(pg_get_serial_sequence('${t}','${auto.c}'), (SELECT MAX(${auto.c}) FROM ${t}))`);
  }
  for (const f of tables.files) {
    const p = join(dir, 'proofs', f.id); if (!existsSync(p)) { missing.push(f.name); continue; }
    const bytes = readFileSync(p); await db.run('INSERT INTO file_data VALUES(?,?)', f.id, bytes);
    if (!(await db.get('SELECT bytes FROM file_data WHERE file_id=?', f.id)).bytes.equals(bytes)) throw new Error(`Proof ${f.name} did not arrive exactly as it was. Nothing was changed.`);
  }
  if (missing.length) console.error(`WARNING: these proofs were not found in ${join(dir, 'proofs')}: ${missing.join(', ')}`);
  await db.exec(PEOPLE); // a copy from an older version has no wallets and holders yet
  return { moves: tables.moves?.length || 0, payments: tables.payments.length, expenses: tables.expenses.length, handovers: tables.handovers.length, proofs: tables.files.length - missing.length };
}
export const restore = (db, dir, file) => { const { tables } = readCopy(file); return db.tx(() => load(db, tables, dir)); };
