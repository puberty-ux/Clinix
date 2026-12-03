// v1.10: قرضه‌ها — people who owe medicine money: personnel (staff) and patients.
// A debt comes from a pharmacy sale given on credit (the sale keeps its unpaid balance and is marked with the
// debtor), or from a manual entry (old debts from the paper notebook). It is settled by cash, by deduction from
// the salary (staff), and/or by a discount. Each person can also have a fixed discount % for credit purchases.
'use strict';

const TABLES_DEBTS = `
CREATE TABLE IF NOT EXISTS debtors (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                                   -- staff | patient
  staff_id INTEGER REFERENCES staff(id), patient_id INTEGER REFERENCES patients(id),
  name TEXT NOT NULL, phone TEXT,
  discount_pct REAL NOT NULL DEFAULT 0, auto_discount INTEGER NOT NULL DEFAULT 0,   -- fixed % on credit purchases (on/off)
  pay_mode TEXT NOT NULL DEFAULT 'cash',                -- usual way to settle: cash | salary (staff)
  credit_limit REAL NOT NULL DEFAULT 0,                 -- 0 = no limit
  note TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_debtors_staff ON debtors(staff_id) WHERE staff_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_debtors_patient ON debtors(patient_id) WHERE patient_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS debt_moves (
  id INTEGER PRIMARY KEY,
  debtor_id INTEGER NOT NULL REFERENCES debtors(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL,                                   -- manual (a debt written by hand) | payment | salary | discount
  amount REAL NOT NULL,                                 -- always positive
  paid REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0,   -- type=manual: how much of it is settled
  to_manual REAL NOT NULL DEFAULT 0,                    -- payment/salary/discount: the part that went to manual debts
  method TEXT, salary_month TEXT, advance_id INTEGER,
  alloc TEXT,                                           -- JSON [[ 'sale' | 'manual', id, amount, sale_payment_id ]]
  note TEXT, station TEXT, undone_at TEXT, undone_by INTEGER,
  created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS ix_debt_moves_debtor ON debt_moves(debtor_id);
CREATE INDEX IF NOT EXISTS ix_debt_moves_date ON debt_moves(date);`;

const ROLES = ['pharmacy', 'reception'];   // + the admin (need() always lets the admin in)

function registerDebts({ route, need, db, ops, audit, bus, UserError }) {
  const fail = (m) => { throw new UserError(m); };
  const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
  const str = (v, n = 300) => { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : null; };
  const isoOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const today = () => ops.today();
  const emit = (type, data) => bus.emit({ type, data, roles: ['pharmacy', 'reception', 'admin'] });
  const central = () => db.getSetting('cashier_mode', 'central') === 'central';

  // ---------------------------------------------------------------- balances
  const SALE_OPEN = "status<>'void' AND debtor_id=?";
  function openItems(debtorId) {
    const sales = db.all(`SELECT id, date, created_at, sale_code code, r2 FROM (SELECT *, ROUND(net - returned - paid, 2) r2 FROM sales WHERE ${SALE_OPEN}) WHERE r2 > 0.001`, [debtorId])
      .map(s => ({ kind: 'sale', id: s.id, date: s.date, at: s.created_at, code: s.code, left: s.r2 }));
    const manual = db.all("SELECT id, date, created_at, ROUND(amount - paid - discount, 2) l FROM debt_moves WHERE debtor_id=? AND type='manual' AND undone_at IS NULL AND amount - paid - discount > 0.001", [debtorId])
      .map(m => ({ kind: 'manual', id: m.id, date: m.date, at: m.created_at, code: 'قرضه دستی', left: m.l }));
    return [...manual, ...sales].sort((a, b) => a.date.localeCompare(b.date) || String(a.at).localeCompare(String(b.at)));
  }
  function balanceOf(debtorId) {
    const s = db.scalar(`SELECT IFNULL(SUM(net - returned - paid), 0) FROM sales WHERE ${SALE_OPEN}`, [debtorId]);
    const m = db.scalar("SELECT IFNULL(SUM(amount - paid - discount), 0) FROM debt_moves WHERE debtor_id=? AND type='manual' AND undone_at IS NULL", [debtorId]);
    return r2(s + m);
  }
  // all people with their totals (one query per table, not per person)
  function summary(where = '', P = []) {
    const people = db.all(`SELECT d.*, s.position staff_position, s.section staff_section, s.active staff_active, p.code patient_code, p.father_name
      FROM debtors d LEFT JOIN staff s ON s.id=d.staff_id LEFT JOIN patients p ON p.id=d.patient_id ${where} ORDER BY d.name`, P);
    const sales = new Map(db.all(`SELECT debtor_id, SUM(net - returned) total, SUM(net - returned - paid) open, SUM(discount) disc, COUNT(*) n, MAX(date) last, MIN(CASE WHEN net - returned - paid > 0.001 THEN date END) oldest
      FROM sales WHERE debtor_id IS NOT NULL AND status<>'void' GROUP BY debtor_id`).map(r => [r.debtor_id, r]));
    const man = new Map(db.all(`SELECT debtor_id, SUM(amount) total, SUM(amount - paid - discount) open, MAX(date) last, MIN(CASE WHEN amount - paid - discount > 0.001 THEN date END) oldest
      FROM debt_moves WHERE type='manual' AND undone_at IS NULL GROUP BY debtor_id`).map(r => [r.debtor_id, r]));
    const moves = new Map(db.all(`SELECT debtor_id, SUM(CASE WHEN type='payment' THEN amount ELSE 0 END) cash, SUM(CASE WHEN type='salary' THEN amount ELSE 0 END) salary,
      SUM(CASE WHEN type='discount' THEN amount ELSE 0 END) discount, MAX(date) last FROM debt_moves WHERE type<>'manual' AND undone_at IS NULL GROUP BY debtor_id`).map(r => [r.debtor_id, r]));
    return people.map(d => {
      const s = sales.get(d.id) || {}, m = man.get(d.id) || {}, v = moves.get(d.id) || {};
      const oldest = [s.oldest, m.oldest].filter(Boolean).sort()[0] || null;
      return { ...d, taken: r2((s.total || 0) + (m.total || 0)), balance: r2((s.open || 0) + (m.open || 0)), paid_cash: r2(v.cash), paid_salary: r2(v.salary), discounted: r2(v.discount),
        sales: s.n || 0, last: [s.last, m.last, v.last].filter(Boolean).sort().pop() || null, oldest, days: oldest ? Math.floor((Date.parse(today()) - Date.parse(oldest)) / 864e5) : 0 };
    });
  }

  // ---------------------------------------------------------------- people
  const debtorOf = (id) => { const d = db.get('SELECT * FROM debtors WHERE id=?', [Number(id)]); if (!d) fail('شخص پیدا نشد'); return d; };
  // find or create the debtor for a staff member / registered patient / a name (walk-in customer)
  function resolve(p, user) {
    if (p.id || p.debtor_id) return debtorOf(p.id || p.debtor_id);
    if (p.kind === 'staff') {
      const s = db.get('SELECT * FROM staff WHERE id=?', [Number(p.staff_id)]); if (!s) fail('کارمند پیدا نشد');
      const d = db.get('SELECT * FROM debtors WHERE staff_id=?', [s.id]); if (d) return d;
      return debtorOf(db.insert('debtors', { kind: 'staff', staff_id: s.id, name: s.name, phone: s.phone || null, pay_mode: 'salary', created_by: user.id }));
    }
    if (p.kind === 'patient' && p.patient_id) {
      const pt = db.get('SELECT * FROM patients WHERE id=?', [Number(p.patient_id)]); if (!pt) fail('مریض پیدا نشد');
      const d = db.get('SELECT * FROM debtors WHERE patient_id=?', [pt.id]); if (d) return d;
      return debtorOf(db.insert('debtors', { kind: 'patient', patient_id: pt.id, name: pt.full_name, phone: pt.phone || null, created_by: user.id }));
    }
    const name = str(p.name, 120); if (!name) fail('نام شخص را بنویسید');
    return debtorOf(db.insert('debtors', { kind: 'patient', name, phone: str(p.phone, 40), created_by: user.id }));
  }

  route('GET', '/api/debts', ({ user, query }) => {
    need(user, ...ROLES);
    const w = [], P = [];
    if (query.kind === 'staff' || query.kind === 'patient') { w.push('d.kind=?'); P.push(query.kind); }
    let rows = summary(w.length ? 'WHERE ' + w.join(' AND ') : '', P);
    if (query.q) { const q = String(query.q).toLowerCase(); rows = rows.filter(d => [d.name, d.phone, d.patient_code, d.father_name].some(x => String(x || '').toLowerCase().includes(q))); }
    if (query.open === '1') rows = rows.filter(d => d.balance > 0.001);
    return rows;
  });
  // people for the picker: debtors + staff + patients (one search)
  route('GET', '/api/debts/people', ({ user, query }) => {
    need(user, ...ROLES);
    const kind = query.kind === 'staff' ? 'staff' : 'patient', q = String(query.q || '').trim();
    const like = `%${q}%`;
    const debtors = summary(`WHERE d.kind=? AND d.active=1 ${q ? 'AND (d.name LIKE ? OR IFNULL(d.phone,\'\') LIKE ? OR IFNULL(p.code,\'\') LIKE ?)' : ''}`, q ? [kind, like, like, like] : [kind]).slice(0, 30);
    let extra = [];
    if (kind === 'staff') extra = db.all(`SELECT id staff_id, name, position, phone FROM staff WHERE active=1 AND id NOT IN (SELECT staff_id FROM debtors WHERE staff_id IS NOT NULL) ${q ? 'AND name LIKE ?' : ''} ORDER BY name LIMIT 30`, q ? [like] : []);
    else if (q) extra = db.all(`SELECT id patient_id, full_name name, father_name, code patient_code, phone FROM patients WHERE id NOT IN (SELECT patient_id FROM debtors WHERE patient_id IS NOT NULL)
      AND (full_name LIKE ? OR code LIKE ? OR IFNULL(phone,'') LIKE ?) ORDER BY id DESC LIMIT 20`, [like, like, like]);
    return { debtors, extra };
  });
  route('POST', '/api/debts/person', ({ user, body, req }) => {
    need(user, ...ROLES);
    let d;
    if (body.id) d = debtorOf(body.id); else d = resolve(body, user);
    // only the fields that were sent are changed
    const row = {};
    if (body.discount_pct !== undefined) row.discount_pct = Math.min(100, Math.max(0, Number(body.discount_pct) || 0));
    if (body.auto_discount !== undefined) row.auto_discount = body.auto_discount ? 1 : 0;
    if (body.pay_mode !== undefined) row.pay_mode = body.pay_mode === 'salary' && d.kind === 'staff' ? 'salary' : 'cash';
    if (body.credit_limit !== undefined) row.credit_limit = Math.max(0, r2(body.credit_limit));
    if (body.note !== undefined) row.note = str(body.note);
    if (body.phone !== undefined) row.phone = str(body.phone, 40);
    if (body.active !== undefined) row.active = body.active ? 1 : 0;
    if (body.name !== undefined && !d.staff_id && !d.patient_id) row.name = str(body.name, 120) || d.name;
    if (Object.keys(row).length) db.update('debtors', d.id, row);
    audit(user, body.id ? 'update' : 'create', 'debtor', d.id, JSON.stringify(row), req);
    return summary('WHERE d.id=?', [d.id])[0];
  });

  // one person: totals, open items and the full history
  route('GET', '/api/debts/person/:id', ({ user, params }) => {
    need(user, ...ROLES);
    const d = summary('WHERE d.id=?', [Number(params.id)])[0]; if (!d) fail('شخص پیدا نشد');
    const sales = db.all(`SELECT s.id, s.sale_code, s.date, s.created_at, s.rx_code, s.subtotal, s.discount, s.net, s.returned, s.paid, ROUND(s.net - s.returned - s.paid, 2) balance, s.status, s.note,
      (SELECT COUNT(*) FROM sale_items WHERE sale_id=s.id) item_count, (SELECT GROUP_CONCAT(name, '، ') FROM (SELECT name FROM sale_items WHERE sale_id=s.id LIMIT 4)) items
      FROM sales s WHERE s.debtor_id=? AND s.status<>'void' ORDER BY s.date DESC, s.id DESC`, [d.id]);
    const moves = db.all('SELECT m.*, u.full_name user_name FROM debt_moves m LEFT JOIN users u ON u.id=m.created_by WHERE m.debtor_id=? ORDER BY m.date DESC, m.id DESC', [d.id]);
    let staff = null;
    if (d.staff_id) staff = db.get('SELECT id, name, position, salary FROM staff WHERE id=?', [d.staff_id]);
    return { person: d, sales, moves, open: openItems(d.id), staff };
  });

  // ---------------------------------------------------------------- credit sales
  // used by /api/sales/create when the sale is given on credit
  function prepareCreditSale(body, user) {
    const d = resolve(body.debtor || {}, user);
    if (!d.active) fail(`حساب قرضه «${d.name}» بسته است`);
    const out = { ...body, paid: 0, pay_method: 'credit' };
    // the person's fixed discount (if switched on and the seller did not choose another one)
    if (d.auto_discount && d.discount_pct > 0 && body.debtor_discount !== false && !(Number(body.discount) > 0) && !(Number(body.discount_pct) > 0)) { out.discount_pct = d.discount_pct; delete out.discount; }
    return { debtor: d, body: out };
  }
  function attachCredit(saleId, d, user) {
    const s = db.get('SELECT * FROM sales WHERE id=?', [saleId]);
    if (d.credit_limit > 0) {
      const after = r2(balanceOf(d.id) + (s.debtor_id === d.id ? 0 : (s.net - s.returned - s.paid)));
      if (after > d.credit_limit + 0.001) fail(`سقف قرضه «${d.name}» ${d.credit_limit} است؛ با این فروش قرضه به ${after} می‌رسد.`);
    }
    db.update('sales', saleId, { debtor_id: d.id, pay_method: 'credit', patient_name: s.patient_name || d.name, patient_id: s.patient_id || d.patient_id || null });
    emit('debt:update', { debtor_id: d.id, name: d.name, sale_code: s.sale_code });
  }
  // the hook for POST /api/sales/create (index.js)
  function createCreditSale(body, user) {
    return db.transaction(() => {
      const { debtor, body: b } = prepareCreditSale(body, user);
      const sale = ops.createSale(b, user);
      attachCredit(sale.id, debtor, user);
      return { ...ops.saleFull(sale.id), debtor: { id: debtor.id, name: debtor.name, kind: debtor.kind, balance: balanceOf(debtor.id) } };
    });
  }

  // an open sale (e.g. waiting at the cashier) is moved to a person's debts, or back to the cashier
  route('POST', '/api/debts/attach-sale', ({ user, body, req }) => {
    need(user, ...ROLES);
    const out = db.transaction(() => {
      const s = db.get('SELECT * FROM sales WHERE id=?', [Number(body.sale_id)]); if (!s) fail('فروش پیدا نشد');
      if (s.status === 'void') fail('این فروش باطل شده');
      if (s.net - s.returned - s.paid <= 0.001) fail('این فروش باقی ندارد');
      const d = resolve(body.debtor || {}, user);
      attachCredit(s.id, d, user);
      return { sale: s.sale_code, debtor: d.id, name: d.name };
    });
    audit(user, 'attach_sale', 'debtor', out.debtor, out.sale, req);
    bus.emit({ type: 'sale:update', data: { id: Number(body.sale_id) }, roles: ['reception', 'pharmacy', 'admin'] });
    return out;
  });
  route('POST', '/api/debts/detach-sale', ({ user, body, req }) => {
    need(user, ...ROLES);
    const s = db.get('SELECT * FROM sales WHERE id=?', [Number(body.sale_id)]); if (!s || !s.debtor_id) fail('این فروش در قرضه‌ها نیست');
    if (db.scalar("SELECT COUNT(*) FROM sale_payments WHERE sale_id=? AND note LIKE 'تسویه قرضه%'", [s.id])) fail('برای این فروش قبلاً پول از حساب قرضه گرفته شده؛ اول آن پرداخت را برگردانید.');
    db.update('sales', s.id, { debtor_id: null, pay_method: 'cash' });
    audit(user, 'detach_sale', 'debtor', s.debtor_id, s.sale_code, req);
    emit('debt:update', { debtor_id: s.debtor_id });
    bus.emit({ type: 'sale:update', data: { id: s.id }, roles: ['reception', 'pharmacy', 'admin'] });
    return true;
  });

  // ---------------------------------------------------------------- manual debts (old notebook, etc.)
  route('POST', '/api/debts/manual', ({ user, body, req }) => {
    need(user, ...ROLES);
    const out = db.transaction(() => {
      const d = resolve(body.debtor || { id: body.debtor_id }, user);
      const amount = r2(body.amount); if (!(amount > 0)) fail('مبلغ قرضه را وارد کنید');
      const date = isoOk(body.date) ? body.date : today();
      if (date > today()) fail('تاریخ نمی‌تواند در آینده باشد');
      const id = db.insert('debt_moves', { debtor_id: d.id, date, type: 'manual', amount, note: str(body.note) || 'قرضه دستی', station: user.station || null, created_by: user.id });
      return { id, debtor_id: d.id };
    });
    audit(user, 'manual_debt', 'debtor', out.debtor_id, String(body.amount), req);
    emit('debt:update', { debtor_id: out.debtor_id });
    return { ...out, balance: balanceOf(out.debtor_id) };
  });

  // ---------------------------------------------------------------- settle: cash / salary + discount
  // the oldest open items are paid first; payments of sales go into the normal sale payments (so the day's
  // accounts see them), a discount lowers the sale's price, salary goes to the staff advances of that month
  function allocate(debtorId, total) {
    let left = r2(total); const out = [];
    for (const it of openItems(debtorId)) { if (left <= 0.001) break; const take = r2(Math.min(left, it.left)); out.push({ ...it, take }); left = r2(left - take); }
    return out;
  }
  route('POST', '/api/debts/settle', ({ user, body, req }) => {
    need(user, ...ROLES);
    const method = body.method === 'salary' ? 'salary' : 'cash';
    const amount = Math.max(0, r2(body.amount));
    const d0 = debtorOf(body.debtor_id);
    const bal = balanceOf(d0.id);
    let discount = Math.max(0, r2(body.discount));
    if (body.discount_pct !== undefined && body.discount_pct !== '' && !(discount > 0)) discount = r2(bal * Math.min(100, Math.max(0, Number(body.discount_pct) || 0)) / 100);
    if (!(amount > 0) && !(discount > 0)) fail('مبلغ پرداخت یا تخفیف را وارد کنید');
    if (r2(amount + discount) > bal + 0.001) fail(`مجموع پرداخت و تخفیف (${r2(amount + discount)}) از قرضه (${bal}) بیشتر است`);
    if (method === 'cash' && amount > 0 && user.role === 'pharmacy' && central()) fail('پول نقد فقط در صندوق پذیرش گرفته می‌شود (تنظیمات: صندوق مرکزی). دواخانه می‌تواند تخفیف یا کسر از معاش ثبت کند.');
    if (method === 'salary' && amount > 0) {
      if (d0.kind !== 'staff' || !d0.staff_id) fail('کسر از معاش فقط برای کارمندان است');
      if (!/^\d{4}-\d{2}$/.test(String(body.salary_month || ''))) fail('ماه معاش را انتخاب کنید');
      const pr = db.get('SELECT * FROM staff_payroll WHERE staff_id=? AND month=?', [d0.staff_id, body.salary_month]);
      if (pr && pr.paid >= pr.net - 0.001 && pr.paid > 0) fail(`معاش ماه ${body.salary_month} قبلاً کامل پرداخت شده؛ ماه دیگری را انتخاب کنید.`);
    }
    const date = isoOk(body.date) && body.date <= today() ? body.date : today();
    const station = user.station === 'browser' ? 'reception' : (user.station || 'reception');
    const note = str(body.note);
    const ids = db.transaction(() => {
      const made = [];
      const apply = (type, total) => {
        if (!(total > 0)) return;
        const parts = allocate(d0.id, total); const alloc = []; let toManual = 0;
        let advanceId = null;
        if (type === 'salary') {
          advanceId = db.insert('staff_advances', { staff_id: d0.staff_id, date, month: body.salary_month, amount: total, source: 'debt', note: 'کسر قرضه دواخانه' + (note ? ' — ' + note : ''), given_by: user.full_name || user.username, created_by: user.id });
        }
        for (const p of parts) {
          if (p.kind === 'manual') {
            const m = db.get('SELECT * FROM debt_moves WHERE id=?', [p.id]);
            db.update('debt_moves', m.id, type === 'discount' ? { discount: r2(m.discount + p.take) } : { paid: r2(m.paid + p.take) });
            alloc.push(['manual', p.id, p.take, null]); toManual = r2(toManual + p.take);
          } else if (type === 'discount') {
            const s = db.get('SELECT * FROM sales WHERE id=?', [p.id]);
            const disc = r2(s.discount + p.take), net = r2(s.net - p.take);
            db.update('sales', s.id, { discount: disc, net, discount_pct: s.subtotal ? r2(disc * 100 / s.subtotal) : 0 });
            alloc.push(['sale', p.id, p.take, null]);
          } else {
            const pid = db.insert('sale_payments', { sale_id: p.id, amount: p.take, method: type === 'salary' ? 'salary' : 'cash', note: 'تسویه قرضه' + (type === 'salary' ? ' (کسر از معاش ' + body.salary_month + ')' : ''), station, created_by: user.id });
            db.run('UPDATE sales SET paid = ROUND(paid + ?, 2) WHERE id=?', [p.take, p.id]);
            alloc.push(['sale', p.id, p.take, pid]);
          }
        }
        made.push(db.insert('debt_moves', { debtor_id: d0.id, date, type, amount: total, to_manual: toManual, method: type === 'payment' ? 'cash' : type, salary_month: type === 'salary' ? body.salary_month : null,
          advance_id: advanceId, alloc: JSON.stringify(alloc), note, station, created_by: user.id }));
      };
      apply(method === 'salary' ? 'salary' : 'payment', amount);
      apply('discount', discount);
      return made;
    });
    audit(user, 'settle_debt', 'debtor', d0.id, JSON.stringify({ amount, discount, method, month: body.salary_month || null }), req);
    emit('debt:update', { debtor_id: d0.id, name: d0.name });
    return { moves: ids, balance: balanceOf(d0.id), discount, amount };
  });

  // undo a payment / salary deduction / discount / manual debt
  route('POST', '/api/debts/undo/:id', ({ user, params, req }) => {
    need(user, ...ROLES);
    const m = db.get('SELECT * FROM debt_moves WHERE id=?', [Number(params.id)]); if (!m) fail('ثبت پیدا نشد');
    if (m.undone_at) fail('این ثبت قبلاً برگردانده شده');
    if (user.role !== 'admin' && m.date !== today()) fail('فقط ثبت‌های امروز برگردانده می‌شوند؛ برای روزهای قبل از مدیر بخواهید.');
    db.transaction(() => {
      if (m.type === 'manual') {
        if (m.paid > 0.001 || m.discount > 0.001) fail('برای این قرضه پرداخت یا تخفیف ثبت شده؛ اول آن‌ها را برگردانید.');
      } else {
        // the newest settlement first: an older one cannot be undone while a newer one still uses the same items
        const later = db.scalar("SELECT COUNT(*) FROM debt_moves WHERE debtor_id=? AND type<>'manual' AND undone_at IS NULL AND id>?", [m.debtor_id, m.id]);
        if (later) fail('اول ثبت‌های بعدی این شخص را برگردانید (از جدیدترین به قدیمی‌ترین).');
        for (const [kind, id, amt, pid] of JSON.parse(m.alloc || '[]')) {
          if (kind === 'manual') { const x = db.get('SELECT * FROM debt_moves WHERE id=?', [id]); if (x) db.update('debt_moves', id, m.type === 'discount' ? { discount: r2(x.discount - amt) } : { paid: r2(x.paid - amt) }); }
          else if (m.type === 'discount') { const s = db.get('SELECT * FROM sales WHERE id=?', [id]); if (s) { const disc = r2(s.discount - amt); db.update('sales', id, { discount: disc, net: r2(s.net + amt), discount_pct: s.subtotal ? r2(disc * 100 / s.subtotal) : 0 }); } }
          else { if (pid) db.run('DELETE FROM sale_payments WHERE id=?', [pid]); db.run('UPDATE sales SET paid = ROUND(paid - ?, 2) WHERE id=?', [amt, id]); }
        }
        if (m.advance_id) db.run('DELETE FROM staff_advances WHERE id=?', [m.advance_id]);
      }
      db.update('debt_moves', m.id, { undone_at: ops.nowStr(), undone_by: user.id });
    });
    audit(user, 'undo_debt', 'debt_move', m.id, JSON.stringify(m), req);
    emit('debt:update', { debtor_id: m.debtor_id });
    return { balance: balanceOf(m.debtor_id) };
  });

  // totals for the dashboard / day account
  const totalOpen = () => r2((db.scalar("SELECT IFNULL(SUM(net - returned - paid),0) FROM sales WHERE debtor_id IS NOT NULL AND status<>'void'") || 0)
    + (db.scalar("SELECT IFNULL(SUM(amount - paid - discount),0) FROM debt_moves WHERE type='manual' AND undone_at IS NULL") || 0));
  route('GET', '/api/debts/totals', ({ user }) => {
    need(user, ...ROLES, 'stock');
    const by = db.all(`SELECT d.kind, COUNT(DISTINCT d.id) people FROM debtors d GROUP BY d.kind`);
    const s = summary().filter(x => x.balance > 0.001);
    return { open: totalOpen(), staff: r2(s.filter(x => x.kind === 'staff').reduce((a, x) => a + x.balance, 0)), patient: r2(s.filter(x => x.kind === 'patient').reduce((a, x) => a + x.balance, 0)),
      people_open: s.length, people: by, over_30: s.filter(x => x.days > 30).length };
  });

  return { createCreditSale, totalOpen, balanceOf };
}

module.exports = { TABLES_DEBTS, registerDebts };
