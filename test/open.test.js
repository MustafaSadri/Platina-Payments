import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { live, AG } from './helpers.js';
const ask = (base, path, headers = {}) => new Promise((ok, no) => http.get(base + '/api/' + path, { headers }, r => { let b = ''; r.on('data', x => { b += x; }).on('end', () => ok({ s: r.statusCode, j: JSON.parse(b) })); }).on('error', no));

test('no-login mode opens the dashboard on this computer only', async t => {
  const a = await live(t, { NO_LOGIN: 'alex' }), me = await ask(a.base, 'me'); assert.deepEqual([me.s, me.j.name, me.j.open], [200, 'Alex', true]);
  assert.equal((await ask(a.base, 'orders?agent=' + AG)).j.orders.length, 3);
  assert.equal((await ask(a.base, 'me', { Host: 'evil.example' })).s, 401); assert.equal((await ask(a.base, 'me', { 'X-Forwarded-For': '1.2.3.4' })).s, 401);
  const x = await fetch(a.base + '/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' }, body: '{}' }); assert.equal(x.status, 403);
});
test('without it a sign-in is needed', async t => { const a = await live(t); assert.equal((await ask(a.base, 'me')).s, 401); });
