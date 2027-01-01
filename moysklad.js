// The only file that talks to MoySklad (JSON API 1.2).
export class MsError extends Error {
  constructor(message, { status = 0, retry = false, after = 0 } = {}) {
    super(message); this.status = status; this.retry = retry; this.after = after;
  }
}
const UUID = /^[0-9a-f-]{36}$/i;
const PAGE = 1000;
const VIRTUAL = 'Virtual Adjustment Payment'; // the checkbox of a payment that brought no money
const OFFICE = 'Select Office', STATUS = 'RECEIVED'; // names of the custom field and the status in MoySklad
const EXPENSE = 'Закупка товаров'; // the category that every payment to a supplier has
const KIND = out => out ? 'paymentout' : 'paymentin';
const CANCELLED = /declin|cancel|отмен|отклон|аннул/i;

export function moysklad({ token, url = 'https://api.moysklad.ru/api/remap/1.2' }) {
  async function call(method, path, body, wait = 20000) {
    let r, text;
    try {
      r = await fetch(url + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(wait),
        headers: { Authorization: 'Bearer ' + token, 'Accept-Encoding': 'gzip', ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      text = await r.text();
    } catch { throw new MsError('MoySklad did not answer', { retry: true }); }
    let j; try { j = JSON.parse(text); } catch { j = null; }
    if (!r.ok) {
      const message = j?.errors?.map(e => e.error).filter(Boolean).join('; ') || 'HTTP ' + r.status;
      throw new MsError(message, { status: r.status, retry: r.status === 429 || r.status >= 500, after: Number(r.headers.get('x-lognex-retry-after')) || 0 });
    }
    if (!j) throw new MsError('MoySklad sent an unreadable answer', { retry: true });
    return j;
  }
  // Reading is safe to repeat, so a busy MoySklad gets two more tries. Writing is repeated only by the queue in server.js.
  async function read(path, params) {
    for (let i = 0; ; i++) {
      try { return await call('GET', path + (params ? '?' + new URLSearchParams(params) : '')); } catch (e) {
        if (e.status !== 429 || i === 2) throw e;
        await new Promise(ok => setTimeout(ok, Math.max(e.after, 1000 * 2 ** i)));
      }
    }
  }
  const isVirtual = d => rowsOf(d.attributes).some(a => a.name === VIRTUAL && a.value === true);
  const href = (type, id) => `${url}/entity/${type}/${id}`;
  const meta = (type, id) => ({ meta: { href: href(type, id), type, mediaType: 'application/json' } });
  const idOf = ref => ref?.meta?.href?.split('?')[0].split('/').pop();
  const one = (type, id) => { if (!UUID.test(id)) throw new MsError('bad id', { status: 404 }); return read(`/entity/${type}/${id}`); };

  const cached = fn => { let value, at = 0; return async () => { if (!at || Date.now() - at > 15 * 60e3) { value = await fn(); at = Date.now(); } return value; }; };
  const rowsOf = l => Array.isArray(l) ? l : l?.rows || [];
  // Orders carry only a link to their status, so the names are read once and kept for 15 minutes.
  const stateNames = cached(async () => new Map(rowsOf((await read('/entity/customerorder/metadata')).states).map(s => [s.id, s.name])));
  // The status that payments get, and the required office field with its choices.
  const setupOf = kind => cached(async () => {
    const [m, fields] = await Promise.all([read(`/entity/${kind}/metadata`), read(`/entity/${kind}/metadata/attributes`)]);
    const status = rowsOf(m.states).find(s => s.name.toUpperCase() === STATUS), field = rowsOf(fields).find(a => a.name === OFFICE), virtual = rowsOf(fields).find(a => a.name === VIRTUAL && a.type === 'boolean');
    if (!field) return { status, field: null, virtual, offices: [] };
    const dict = field.customEntityMeta.href.replace(/\/metadata$/, '').split('/').pop();
    return { status, field, virtual, dict, offices: (await read('/entity/customentity/' + dict)).rows.map(o => ({ id: o.id, name: o.name })) };
  });
  const setups = { paymentin: setupOf('paymentin'), paymentout: setupOf('paymentout') };
  const expenseId = cached(async () => {
    const e = (await read('/entity/expenseitem')).rows.find(x => x.name === EXPENSE); if (!e) throw new MsError(`The expense category "${EXPENSE}" is missing in MoySklad`);
    return e.id;
  });
  const toInvoice = d => ({ id: d.id, name: d.name, moment: String(d.moment), due: Math.round(d.sum - (d.payedSum || 0)), agent: idOf(d.agent), order: idOf(d.customerOrder), applicable: d.applicable !== false });
  const toBill = d => ({ id: d.id, name: d.name, moment: String(d.moment), date: String(d.moment).slice(0, 10), order: d.purchaseOrder?.name || '', sum: Math.round(d.sum), due: Math.round(d.sum - (d.payedSum || 0)),
    agent: idOf(d.agent), agentName: d.agent?.name || '', org: idOf(d.organization), foreign: d.rate?.value != null && d.rate.value !== 1, applicable: d.applicable !== false });
  async function pages(path, params, size = PAGE) { // if any page fails the whole call fails, so nothing is missing silently
    const rows = [];
    for (let offset = 0; ; offset += size) { const r = await read(path, { limit: size, offset, ...params }); rows.push(...r.rows); if (r.rows.length < size) return rows; }
  }
  const toOrder = (d, names) => ({
    id: d.id, name: d.name, moment: String(d.moment), date: String(d.moment).slice(0, 10), state: names.get(idOf(d.state)) || '',
    sum: Math.round(d.sum), due: Math.round(d.sum - (d.payedSum || 0)), agent: idOf(d.agent), org: idOf(d.organization), invoiceIds: (d.invoicesOut || []).map(idOf),
    foreign: d.rate?.value != null && d.rate.value !== 1, applicable: d.applicable !== false,
  });

  return {
    live: true,
    async agents(search) {
      const r = await read('/entity/counterparty', { limit: 25, filter: 'archived=false', ...(search ? { search } : { order: 'updated,desc' }) });
      return r.rows.map(a => ({ id: a.id, name: a.name }));
    },
    async agent(id) { const a = await one('counterparty', id); return { id: a.id, name: a.name }; },
    // Every unpaid order of one customer, oldest first, with its invoices.
    async orders(agent) {
      if (!UUID.test(agent)) return [];
      const q = { order: 'moment,asc', filter: 'agent=' + href('counterparty', agent) };
      const [names, rows, invoices] = await Promise.all([stateNames(), pages('/entity/customerorder', q), pages('/entity/invoiceout', q)]);
      const byOrder = new Map();
      for (const i of invoices.map(toInvoice)) if (i.applicable) byOrder.set(i.order, [...(byOrder.get(i.order) || []), i]);
      return rows.map(d => ({ ...toOrder(d, names), invoices: (byOrder.get(d.id) || []).map(i => i.name) })).filter(o => o.applicable && o.due > 0 && !CANCELLED.test(o.state))
        .sort((a, b) => a.moment < b.moment ? -1 : a.moment > b.moment ? 1 : 0);
    },
    async order(id) { return toOrder(await one('customerorder', id), await stateNames()); },
    // The invoices of one order that still have something to pay, oldest first.
    // `own` is what the payment that is being changed already pays there: that money is free to be linked again.
    async unpaidInvoices(order, own = () => 0) {
      const l = (await Promise.all(order.invoiceIds.map(async id => toInvoice(await one('invoiceout', id))))).map(i => ({ ...i, due: i.due + own(i.id) }));
      return l.filter(i => i.applicable && i.due > 0 && i.agent === order.agent).sort((a, b) => a.moment < b.moment ? -1 : 1);
    },
    // Supplier invoices that we still have to pay, oldest first: everybody's, or one counterparty's. MoySklad adds names only to pages of up to 100.
    async bills(agent) {
      if (agent && !UUID.test(agent)) return [];
      const l = await pages('/entity/invoicein', { order: 'moment,asc', expand: 'agent,purchaseOrder', ...(agent && { filter: 'agent=' + href('counterparty', agent) }) }, 100);
      return l.map(toBill).filter(b => b.applicable && b.due > 0).sort((a, b) => a.moment < b.moment ? -1 : a.moment > b.moment ? 1 : 0);
    },
    async bill(id) { return toBill(await one('invoicein', id)); },
    // What MoySklad says we owe in total, with everything counted. Below zero: they owe us.
    async owed(agent) { return UUID.test(agent) ? Math.round((await read('/report/counterparty/' + agent)).balance) : null; },
    offices: async () => (await setups.paymentin()).offices,
    // Payments of one customer with the same amount, dated close to this one. Used to warn about entering a payment twice.
    async similar(agent, amount, from, to, out) {
      if (!UUID.test(agent)) return [];
      const l = await pages('/entity/' + KIND(out), { order: 'moment,desc', filter: `agent=${href('counterparty', agent)};moment>=${from} 00:00:00;moment<=${to} 23:59:59` });
      return l.filter(p => p.applicable !== false && Math.round(p.sum) === amount).map(p => ({ id: p.id, name: p.name, date: String(p.moment).slice(0, 10) }));
    },
    // One payment as MoySklad has it now, with what it is linked to.
    async payment(id, out) {
      const d = await one(KIND(out), id); if (d.deleted) throw new MsError('This payment was deleted in MoySklad', { status: 404 });
      return { id: d.id, name: d.name, date: String(d.moment).slice(0, 10), sum: Math.round(d.sum), agent: idOf(d.agent), applicable: d.applicable !== false, virtual: isVirtual(d), note: d.description || '',
        links: rowsOf(d.operations).filter(o => o.linkedSum > 0).map(o => ({ type: o.meta.type, id: idOf(o), amount: Math.round(o.linkedSum) })) };
    },
    // Money received by anybody since a date, newest first. MoySklad adds names only to pages of up to 100.
    async received(from) {
      const l = await pages('/entity/paymentin', { order: 'moment,desc', expand: 'agent,owner', filter: `moment>=${from} 00:00:00` }, 100);
      return l.filter(d => d.applicable !== false && !isVirtual(d) && !(d.rate?.value != null && d.rate.value !== 1)).map(d => ({ id: d.id, name: d.name, date: String(d.moment).slice(0, 10), sum: Math.round(d.sum), agent: d.agent?.name || '', owner: d.owner?.name || '', note: d.description || '',
        office: rowsOf(d.attributes).find(a => a.name === OFFICE)?.value?.name || '' }));
    },
    async findPayment(syncId, out) { return (await read('/entity/' + KIND(out), { filter: 'syncId=' + syncId })).rows[0] || null; },
    // Which of these payments no longer count in MoySklad: deleted (also from the recycle bin) or un-posted.
    // The list only narrows the search; each missing payment is then opened by itself, so a slow list never causes a false alarm.
    async gone(ids, out) {
      const found = [];
      for (let i = 0; i < ids.length; i += 50) {
        const part = ids.slice(i, i + 50), fine = new Set((await read('/entity/' + KIND(out), { limit: 100, filter: part.map(id => 'id=' + id).join(';') })).rows.filter(p => p.applicable !== false && !p.deleted).map(p => p.id));
        for (const id of part.filter(id => !fine.has(id))) {
          let p; try { p = await one(KIND(out), id); } catch (e) { if (e.status !== 404) throw e; }
          if (!p || p.deleted) found.push({ id, why: 'deleted', on: p ? String(p.deleted).slice(0, 10) : null });
          else if (p.applicable === false) found.push({ id, why: 'unposted', on: null });
        }
      }
      return found;
    },
    async fileNames(id, out) { return (await read(`/entity/${KIND(out)}/${id}/files`)).rows.map(f => f.filename); },
    addFile: (id, filename, bytes, out) => call('POST', `/entity/${KIND(out)}/${id}/files/batch`, [{ filename, content: bytes.toString('base64') }], 90000),
    // With an `id` the payment that already exists is changed instead; its status, owner and number stay as they are.
    async createPayment(p, id) {
      const kind = KIND(p.out), { status, field, virtual, dict } = await setups[kind](), expense = p.out && await expenseId(), owner = !id && p.owner && await one('employee', p.owner);
      // Without its checkbox an adjustment would look like real money, so then it is not created at all.
      if (p.method === 'adjust' && !virtual) throw new MsError(`The checkbox "${VIRTUAL}" is missing in MoySklad`);
      const fill = (a, value) => ({ meta: { href: `${url}/entity/${kind}/metadata/attributes/${a.id}`, type: 'attributemetadata', mediaType: 'application/json' }, value });
      const attributes = [field && p.office_id && fill(field, { meta: { href: `${url}/entity/customentity/${dict}/${p.office_id}`, type: 'customentity', mediaType: 'application/json' } }), p.method === 'adjust' && fill(virtual, true)].filter(Boolean);
      const operations = p.links.map(l => ({ ...meta(l.type, l.id), linkedSum: l.amount }));
      if (id) {
        const now = await this.payment(id, p.out), d = await call('PUT', `/entity/${kind}/${id}`, { sum: p.amount, description: p.description, operations, attributes,
          ...(now.date !== p.date && { moment: p.moment }), ...(now.agent !== p.agent_id && { agent: meta('counterparty', p.agent_id), organization: meta('organization', p.org_id) }) });
        // Read again, so that "changed" is only said when MoySklad really has the new amount and links.
        const is = await this.payment(id, p.out), sign = l => l.map(x => x.id + x.amount).sort().join(); if (is.sum !== p.amount || is.date !== p.date || sign(is.links) !== sign(p.links)) throw new MsError('MoySklad did not take over the change completely. Check this payment there, then try again.');
        return d;
      }
      return call('POST', '/entity/' + kind, {
        syncId: p.id, organization: meta('organization', p.org_id), agent: meta('counterparty', p.agent_id),
        moment: p.moment, applicable: true, sum: p.amount, description: p.description,
        ...(operations.length && { operations }),
        ...(expense && { expenseItem: meta('expenseitem', expense) }),
        ...(status && !p.out && { state: { meta: status.meta } }),
        ...(attributes.length && { attributes }),
        ...(owner && { owner: meta('employee', owner.id), group: { meta: owner.group.meta } }),
      });
    },
  };
}

// Practice mode: made-up customers and orders. Nothing leaves this computer.
export function practice() {
  const customers = [['ООО «Пример Восток»', [185000, 92000, 340000]], ['Sample Trading LLC', [410000]], ['ИП Образцов А. А.', [57500, 61000]], ['Demo Retail', []]]
    .map(([name, sums], i) => ({
      id: 'practice-' + i, name,
      orders: sums.map((v, k) => { const date = `2026-12-${String(3 + i * 4 + k * 5).padStart(2, '0')}`; return { id: `practice-${i}-${k}`, name: 'ЗП-' + (100 + i * 10 + k), moment: date, date, state: '', sum: v * 100, due: v * 100, agent: 'practice-' + i, org: 'practice', foreign: false, applicable: true, invoices: k ? [] : ['СЧ-' + (100 + i * 10)] }; }),
    }));
  const bills = [['ООО «Поставщик Пример»', [240000, 515000]], ['Sample Supplier Ltd', [98000]]].flatMap(([agentName, sums], i) => sums.map((v, k) => ({
    id: `practice-b${i}-${k}`, name: 'СП-' + (200 + i * 10 + k), order: 'ЗК-' + (200 + i * 10 + k), date: `2026-12-0${2 + i + k * 4}`, sum: v * 100, due: v * 100, agent: 'practice-s' + i, agentName, org: 'practice', foreign: false, applicable: true })));
  const missing = () => { throw new MsError('Not found', { status: 404 }); };
  return {
    live: false,
    agents: async s => customers.filter(a => a.name.toLowerCase().includes(s.toLowerCase())).map(({ id, name }) => ({ id, name })),
    agent: async id => { const a = customers.find(a => a.id === id); if (a) return { id: a.id, name: a.name }; const b = bills.find(b => b.agent === id) || missing(); return { id, name: b.agentName }; },
    bills: async id => bills.filter(b => !id || b.agent === id),
    bill: async id => bills.find(b => b.id === id) || missing(),
    owed: async () => null,
    orders: async id => customers.find(a => a.id === id)?.orders || [],
    order: async id => customers.flatMap(a => a.orders).find(o => o.id === id) || missing(),
    similar: async () => [],
    received: async () => [{ id: '00000000-0000-4000-8000-00000000000a', name: '00901', date: '2027-01-01', sum: 2500000, agent: 'Sample Trading LLC', owner: 'Klim', office: 'Babylon Office', note: 'practice' }],
    payment: async id => (id === '00000000-0000-4000-8000-00000000000a' ? { id, name: '00901', date: '2027-01-01', sum: 2500000, agent: 'practice-1', agentName: 'Sample Trading LLC', applicable: true, virtual: false, note: '', links: [] } : missing()),
    offices: async () => [{ id: 'berlin', name: 'Berlin Office' }, { id: 'babylon', name: 'Babylon Office' }],
  };
}
