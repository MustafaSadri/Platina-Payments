// npm test                  all tests
// npm test -- usdt cards    only these
// Starts a real PostgreSQL on this computer for the tests and stops it afterwards. It never touches Neon or MoySklad.
import EmbeddedPostgres from 'embedded-postgres'; import { spawn } from 'node:child_process'; import { createServer } from 'node:net';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'pp-pg-')), port = await new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const server = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'test', persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'fsync=off', '-c', 'max_connections=200', '-c', 'listen_addresses=127.0.0.1'], onLog() {}, onError() {} });
await server.initialise(); await server.start();
const only = process.argv.slice(2), files = readdirSync(import.meta.dirname).filter(f => f.endsWith('.test.js') && (!only.length || only.includes(f.slice(0, -8)))).map(f => join(import.meta.dirname, f));
const code = await new Promise(ok => spawn(process.execPath, ['--test', '--test-concurrency=6', '--test-timeout=60000', ...files], { stdio: 'inherit', env: { ...process.env, TEST_DATABASE_URL: `postgresql://postgres:test@127.0.0.1:${port}/postgres` } }).on('exit', ok));
await server.stop(); try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows still holds a file; it is only a temporary folder */ }
process.exitCode = code ?? 1;
