// End-to-end API test: reception → doctor → pharmacy / laboratory → stock reports.
// Usage: node scripts/selftest.js [path/to/Database.xlsx]
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { createServer } = require('../server');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acdb-test-'));
let base, srv;
async function call(token, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!j.ok) { const e = new Error(j.error); e.status = r.status; throw e; }
  return j.data;
}
const login = async (u, p, station) => (await call(null, 'POST', '/api/login', { username: u, password: p, station })).token;
const ok = (m) => console.log('  ✓', m);

const r2 = (x) => Math.round(Number(x) * 100) / 100;
(async () => {
  // localStation 'any' + no forced password change: the original workflow tests run as before from this PC;
  // the v1.9 rules (approved computers, HTTPS, passwords) are tested in scripts/securitytest.js
  srv = await createServer({ dataDir: dir, port: 0 + 8790, discovery: false, log: () => { }, localStation: 'any', enforcePasswordChange: false });
  base = `http://127.0.0.1:${srv.port}`;
  console.log('server', base, dir);
  const A = await login('admin', '1234', 'admin');
  const boot = await call(A, 'GET', '/api/bootstrap');
  assert.equal(boot.doctors.length, 2); ok('bootstrap: 2 doctors, ' + boot.services.length + ' services');

  // users for every station
  const drAbedi = boot.doctors[0];
  for (const [u, role, extra] of [['reception', 'reception'], ['dr', 'doctor', { doctor_id: drAbedi.id }], ['pharm', 'pharmacy'], ['stock', 'stock'], ['lab', 'lab']])
    await call(A, 'POST', '/api/users/save', { username: u, password: '1111', full_name: u, role, active: 1, ...(extra || {}) });
  ok('users created');
  await assert.rejects(login('pharm', '1111', 'doctor'), /اجازه ورود/); ok('station lock works');
  const R = await login('reception', '1111', 'reception'), D = await login('dr', '1111', 'doctor'), P = await login('pharm', '1111', 'pharmacy'), S = await login('stock', '1111', 'stock'), L = await login('lab', '1111', 'lab');
  await assert.rejects(call(P, 'GET', '/api/reports/dashboard'), /دسترسی/); ok('pharmacy cannot open stock dashboard');

  // stock: purchase factor with two medicines, 30% markup, partial payment
  const meds = await call(S, 'GET', '/api/list/medicines?q=Paracetamol');
  const para = meds.find(m => m.name === 'Paracetamol'); const amox = (await call(S, 'GET', '/api/list/medicines?q=Amoxicillin')).find(m => m.name === 'Amoxicillin');
  const pur = await call(S, 'POST', '/api/purchases/save', { factor_no: 'A-77', supplier_name: 'خواجه', date: srv.ops.today(), receiver: 'مصطفی', pay_type: 'installment', paid: 500,
    items: [{ medicine_id: para.id, qty: 100, bonus: 0, buy_price: 5, markup_pct: 30, batch_no: 'B1', expiry: '2027-06' }, { medicine_id: amox.id, qty: 50, buy_price: 10, markup_pct: 20, expiry: '2027-01' }] });
  assert.equal(pur.net, 1000); assert.equal(pur.paid, 500); assert.equal(pur.pay_status, 'partial');
  const para2 = await call(S, 'GET', '/api/medicine/' + para.id); assert.equal(para2.stock, 100); assert.equal(para2.sell_price, 6.5);
  ok(`purchase ${pur.ref_no}: net ${pur.net}, paid ${pur.paid}, paracetamol stock ${para2.stock} sell ${para2.sell_price}`);
  const pur2 = await call(S, 'POST', '/api/purchases/pay/' + pur.id, { amount: 300, date: srv.ops.today(), paid_by: 'مصطفی' });
  assert.equal(pur2.balance, 200); ok('installment paid, balance 200');

  // reception: new patient + OPD visit → turn 1
  const opd = boot.services.find(s => s.code === 'OPD');
  const v = await call(R, 'POST', '/api/visits/create', { patient: { full_name: 'احمد', father_name: 'محمود', sex: 'M', age_years: 30, phone: '0700000000' }, service_id: opd.id, doctor_id: drAbedi.id, fee: 300, discount: 50 });
  assert.equal(v.turn_no, 1); assert.equal(v.net, 250); assert.equal(v.paid, 250);
  const v2 = await call(R, 'POST', '/api/visits/create', { patient: { full_name: 'فاطمه', father_name: 'علی', sex: 'F', age_years: 25 }, service_name: 'حجامت', fee: 200, save_service: 1 });
  assert.equal(v2.turn_no, 1); ok(`visit ${v.visit_no} turn ${v.turn_no} (${v.patient_code}); custom service visit turn ${v2.turn_no}`);
  const res = await call(R, 'POST', '/api/visits/create', { patient_id: v.patient_id, service_id: opd.id, doctor_id: drAbedi.id, visit_date: '2030-01-01', reserve: 1, reserved_time: '09:30' });
  assert.equal(res.status, 'reserved'); ok('reservation created for a future date');

  // doctor: queue, encounter with prescription + lab request + discount
  const queue = await call(D, 'GET', `/api/list/visits?eq.visit_date=${srv.ops.today()}&eq.doctor_id=${drAbedi.id}`);
  assert.ok(queue.find(q => q.id === v.id)); ok('doctor sees the visit in the queue');
  const cbc = (await call(D, 'GET', '/api/list/lab_tests?q=CBC')).find(t => t.code === 'CBC');
  const hb = (await call(D, 'GET', '/api/list/lab_tests?q=HGB')).find(t => t.code === 'HGB');
  const enc = await call(D, 'POST', '/api/encounter/save', { visit_id: v.id, bp_sys: 120, bp_dia: 80, pulse: 76, temp: 37.2, weight: 70, complaint: 'سردردی', diagnosis: 'Tension headache',
    print_opts: { vitals: 1 }, visit_discount: 50,
    rx: { discount_pct: 10, items: [{ medicine_id: para.id, name: 'Paracetamol', form: 'Tablet', strength: '500', unit: 'mg', dose: '1', frequency: 'روزانه سه بار', timing: 'بعد از غذا', duration: 5, duration_unit: 'روز', qty: 15 },
      { medicine_id: amox.id, name: 'Amoxicillin', form: 'Capsule', strength: '500', unit: 'mg', dose: '1', frequency: 'هر ۸ ساعت', duration: 7, duration_unit: 'روز', qty: 21 }] },
    lab: { test_ids: [cbc.id], discount_pct: 0 } });
  assert.ok(enc.rx.rx_code.startsWith('RX-')); assert.ok(enc.lab.lab_code.startsWith('LB-'));
  ok(`encounter saved → ${enc.rx.rx_code} / ${enc.lab.lab_code}`);
  const vv = await call(R, 'GET', '/api/get/visits/' + v.id); assert.equal(vv.balance, -50); ok('doctor discount → refund 50 due at reception');
  await call(R, 'POST', '/api/visits/pay/' + v.id, { amount: -50, note: 'تخفیف داکتر' });

  // pharmacy: open by numeric code, dispense with doctor discount
  const num = enc.rx.rx_code.replace(/\D/g, '');
  const rx = await call(P, 'GET', '/api/rx/' + Number(num));
  assert.equal(rx.items.length, 2); assert.equal(rx.items[0].match.id, para.id);
  const sale = await call(P, 'POST', '/api/sales/create', { prescription_id: rx.id, discount_pct: rx.discount_pct, items: rx.items.map(i => ({ medicine_id: i.match.id, qty: i.qty, rx_item_id: i.id })) });
  // 15*6.5 = 97.5 ; amox sell 12 *21 = 252 → 349.5 ; -10% = 314.55
  assert.equal(sale.subtotal, 349.5); assert.equal(sale.net, 314.55); assert.equal(sale.cost, 15 * 5 + 21 * 10);
  ok(`sale ${sale.sale_code}: subtotal ${sale.subtotal} net ${sale.net} cost ${sale.cost} profit ${sale.profit}`);
  const rxAfter = await call(P, 'GET', '/api/rx/' + enc.rx.rx_code); assert.equal(rxAfter.status, 'dispensed'); ok('prescription marked dispensed');
  await assert.rejects(call(D, 'POST', '/api/encounter/save', { id: enc.encounter_id, visit_id: v.id, rx: { items: [{ name: 'X' }] } }), /تحویل/); ok('dispensed prescription is locked for the doctor');
  await assert.rejects(call(P, 'POST', '/api/sales/create', { items: [{ medicine_id: para.id, qty: 1000 }] }), /موجودی کافی نیست/); ok('stock shortage blocked');
  const ret = await call(P, 'POST', '/api/sales/return/' + sale.id, { items: [{ sale_item_id: sale.items[0].id, qty: 5 }], note: 'برگشت' });
  assert.equal(ret.status, 'partial_return'); const para3 = await call(S, 'GET', '/api/medicine/' + para.id); assert.equal(para3.stock, 90);
  ok(`return 5 → stock ${para3.stock}, returned ${ret.returned}`);
  // edit purchase quantity, cannot drop below sold
  await assert.rejects(call(S, 'POST', '/api/purchases/save', { ...pur, items: [{ ...pur.items[0], qty: 5 }, pur.items[1]] }), /کمتر از مقدار فروخته/); ok('purchase edit below sold qty blocked');

  // central cashier: the pharmacy sale above was not paid at the pharmacy → reception collects it
  assert.equal(sale.paid, 0); ok('central cashier: pharmacy sale waits for payment at reception');
  const pend = await call(R, 'GET', '/api/cashier/pending');
  assert.ok(pend.sales.find(x => x.id === sale.id)); assert.ok(pend.labs.find(x => x.lab_code === enc.lab.lab_code)); ok('reception sees pharmacy + lab bills');
  const saleBal = (await call(R, 'GET', '/api/get/sales/' + sale.id)).balance;
  await call(R, 'POST', '/api/cashier/pay', { kind: 'sale', id: sale.id, amount: saleBal });
  assert.equal((await call(P, 'GET', '/api/sales/' + sale.id)).balance, 0); ok(`reception collected pharmacy bill ${saleBal}`);
  await assert.rejects(call(P, 'POST', '/api/sales/pay/' + sale.id, { amount: 1 }), /صندوق/); ok('pharmacy cannot take money in central mode');

  // laboratory materials (reagents) used automatically per test
  const item = await call(L, 'POST', '/api/save/lab_items', { name: 'CBC reagent', unit: 'تست', reorder_level: 5 });
  await call(L, 'POST', '/api/lab/items/move', { item_id: item, qty: 100, kind: 'in', unit_cost: 10 });
  const cbcFull = (await call(L, 'GET', '/api/lab/catalog')).tests.find(t => t.code === 'CBC');
  await call(L, 'POST', '/api/lab/test/save', { id: cbcFull.id, items: [{ item_id: item, qty: 1 }] });

  // laboratory: billed at reception (clinic reception ↔ lab reception), results at the lab
  const lr = await call(L, 'GET', '/api/lab/req/' + enc.lab.lab_code);
  const labBill = await call(R, 'POST', '/api/cashier/pay', { kind: 'lab', id: lr.id, amount: lr.subtotal, discount: 0 });
  const rec = labBill.data;
  assert.equal(rec.status, 'received'); assert.equal(rec.paid, rec.net);
  assert.equal((await call(L, 'GET', '/api/lab/items/' + item)).stock, 99); ok('lab billed & paid at reception, reagent stock 100 → 99');
  const results = rec.tests.filter(t => t.result_type === 'numeric').map(t => ({ test_id: t.id, value: t.code === 'HGB' ? '9.5' : '5', flag: t.code === 'HGB' ? 'L' : null }));
  const done = await call(L, 'POST', '/api/lab/results/' + rec.id, { results, status: 'approved' });
  assert.equal(done.status, 'approved'); ok(`lab ${done.lab_code}: received ${rec.net}, ${results.length} results approved`);
  const file = await call(D, 'GET', '/api/patient-file/' + v.patient_id);
  assert.ok(file.labs[0].results.length >= results.length); assert.equal(file.prescriptions.length, 1); ok('doctor sees lab results + prescription in patient file');
  const walk = await call(L, 'POST', '/api/lab/walkin', { patient: { full_name: 'کریم', sex: 'M', age_years: 40 }, test_ids: [hb.id] });
  ok('walk-in lab request ' + walk.lab_code);
  const rwalk = await call(R, 'POST', '/api/lab/walkin', { patient: { full_name: 'نسیمه', sex: 'F', age_years: 3, age_months: 4 }, test_ids: [cbc.id] });
  const rpaid = await call(R, 'POST', '/api/lab/receive/' + rwalk.id, {});
  assert.equal(rpaid.paid, rpaid.net); assert.equal((await call(L, 'GET', '/api/lab/items/' + item)).stock, 98); ok('lab registration at reception with payment ' + rwalk.lab_code);
  await call(L, 'POST', '/api/lab/receive/' + walk.id, {}); await call(L, 'POST', '/api/lab/cancel/' + walk.id, { reason: 'test' }); ok('lab cancel returns materials');
  await assert.rejects(call(R, 'POST', '/api/lab/results/' + rec.id, { results: [] }), /دسترسی/); ok('reception cannot enter lab results');

  // laboratory v3: reception types (insurance share), referrers, answer date, kits with alarm/critical ranges, re-flagging, statistics
  const cat3 = await call(L, 'GET', '/api/lab/catalog');
  const ins = cat3.reception_types.find(x => x.code === 'INS');
  await call(L, 'POST', '/api/save/lab_reception_types', { id: ins.id, active: 1, required_fields: '[]' });
  await call(L, 'POST', '/api/lab/test/save', { id: hb.id, price_ins: 200 });
  const refId = await call(L, 'POST', '/api/save/lab_referrers', { name: 'دوکتور بیرونی', council_no: 'MC-77', specialty: 'داخله' });
  const iw = await call(L, 'POST', '/api/lab/walkin', { patient: { full_name: 'بیمه‌شده', sex: 'F', age_years: 30, tazkira: '1234' }, test_ids: [hb.id], reception_type_id: ins.id, referrer_id: refId, fasting: 'fast', clinical_notes: 'anemia?', urgent: 0 });
  assert.equal(iw.subtotal, 200); assert.equal(iw.org_share, 140); assert.equal(iw.net, 60); ok('insurance reception: price 200, organisation 140, patient pays 60');
  const iwr = await call(L, 'POST', '/api/lab/receive/' + iw.id, { paid: 0 });
  assert.ok(iwr.answer_date >= srv.ops.today()); assert.equal(iwr.doctor_name, 'دوکتور بیرونی'); ok('answer date ' + iwr.answer_date + ', outside referrer kept');
  const rep1 = await call(L, 'GET', `/api/lab/repeat-check?patient_id=${iw.patient_id}&test_ids=${hb.id}`); assert.equal(rep1.length, 1); ok('same-day repeated test detected');
  const kit = await call(L, 'POST', '/api/lab/kit/save', { test_id: hb.id, name: 'Pars Azmun', lot_no: 'L-55', expiry: '2027-06-30', method: 'Photometric', active: 1, copy_ranges_from: 0 });
  const tsave = (await call(L, 'GET', '/api/lab/catalog')).ranges.filter(r => r.test_id === hb.id && r.kit_id === kit.id);
  assert.ok(tsave.length > 0); ok(`kit ${kit.name} lot ${kit.lot_no} active with ${tsave.length} copied ranges`);
  await call(L, 'POST', '/api/lab/test/save', { id: hb.id, possible_low: 1, possible_high: 25, ranges: [{ sex: 'A', kit_id: kit.id, low: 12, high: 16, crit_low: 6, crit_high: 20 }] });
  await assert.rejects(call(L, 'POST', '/api/lab/results/' + iw.id, { results: [{ test_id: hb.id, value: '40' }] }), /محدوده ممکن/); ok('value outside the possible range rejected');
  const r3 = await call(L, 'POST', '/api/lab/results/' + iw.id, { results: [{ test_id: hb.id, value: '5', flag: 'L' }], status: 'completed' });
  assert.equal(r3.tests.find(t => t.id === hb.id).kit.lot_no, 'L-55'); assert.ok(r3.checked_by_name); ok('result stored with kit lot, checked by ' + r3.checked_by_name);
  const ap = await call(L, 'POST', '/api/lab/apply-ranges', { test_id: hb.id, from: srv.ops.today(), to: srv.ops.today() });
  const r4 = await call(L, 'GET', '/api/lab/req/x?id=' + iw.id); assert.equal(r4.results.find(x => x.test_id === hb.id).flag, 'LL'); ok(`ranges re-applied to ${ap.changed} result(s): 5 g/dL → LL (critical)`);
  const st = await call(L, 'GET', `/api/lab/stats?from=${srv.ops.today()}&to=${srv.ops.today()}&billed=all`);
  assert.ok(st.totals.count >= 3 && st.totals.org_share >= 140 && st.byHour.length >= 1); ok(`patient statistics: ${st.totals.count} receptions, organisation share ${st.totals.org_share}, debtors ${st.totals.balance}`);
  const di = await call(L, 'GET', `/api/lab/doctor-income?from=${srv.ops.today()}&to=${srv.ops.today()}`);
  assert.ok(di.rows.find(x => x.name === 'دوکتور بیرونی' && x.council_no === 'MC-77')); ok('referring doctor income: ' + di.rows.map(x => `${x.name} ${x.income}`).join(' · '));
  const prevReq = await call(L, 'POST', '/api/lab/walkin', { patient_id: iw.patient_id, test_ids: [hb.id] });
  assert.equal(prevReq.prev[hb.id][0].value, '5'); ok('previous answers (Prev Res) shown for the next request');

  // deposits, in-patients (beds), day accounts, cash close
  await call(R, 'POST', '/api/cashier/deposit', { patient_id: v.patient_id, amount: 1000 });
  const board = await call(R, 'GET', '/api/ipd/board'); const bed = board[0].beds[0];
  const adm = await call(R, 'POST', '/api/ipd/admit', { patient_id: v.patient_id, doctor_id: drAbedi.id, bed_id: bed.id, diagnosis: 'Dehydration', deposit: 500 });
  await assert.rejects(call(R, 'POST', '/api/ipd/admit', { patient: { full_name: 'x' }, bed_id: bed.id }), /خالی نیست/);
  await call(D, 'POST', '/api/ipd/charge/' + adm.id, { name: 'سیروم', amount: 300 });
  const bed2 = board[0].beds[1]; await call(R, 'POST', '/api/ipd/transfer/' + adm.id, { bed_id: bed2.id });
  const dis = await call(R, 'POST', '/api/ipd/discharge/' + adm.id, { discount: 0 });
  assert.equal(dis.status, 'discharged'); assert.ok(dis.net >= 1300);
  const payAdm = await call(R, 'POST', '/api/cashier/pay', { kind: 'admission', id: adm.id, amount: dis.net - dis.paid - 200 });
  await call(R, 'POST', '/api/cashier/pay', { kind: 'admission', id: adm.id, amount: 200, from_deposit: 1 });
  const acc = await call(R, 'GET', '/api/cashier/patient/' + v.patient_id);
  assert.equal(acc.deposit, 800); assert.equal(acc.admissions[0].balance, 0); ok(`in-patient ${adm.adm_no}: bed + charges ${dis.net}, paid (deposit left ${acc.deposit})`);
  const tday = srv.ops.today();
  const day = await call(R, 'GET', '/api/cashier/day?from=' + tday);
  assert.ok(day.totals.sale > 0 && day.totals.lab > 0 && day.totals.visit > 0 && day.totals.admission > 0); ok(`reception day accounts: all ${day.totals.all} (fees ${day.totals.visit}, lab ${day.totals.lab}, pharmacy ${day.totals.sale}, beds ${day.totals.admission})`);
  const close = await call(R, 'POST', '/api/cashier/close', { counted: day.totals.net, handed_to: 'مدیر' }); assert.equal(close.difference, 0); ok('cash close recorded');

  // doctors load & schedule, queue display, reorder suggestions, alternatives
  await call(A, 'POST', '/api/doctors/schedule/' + drAbedi.id, { rows: [{ weekday: new Date().getDay(), start_time: '08:00', end_time: '12:00', max_patients: 20 }] });
  const load = await call(R, 'GET', '/api/doctor-load'); assert.equal(load.find(d => d.id === drAbedi.id).max_patients, 20); ok('doctor schedule & load');
  await call(D, 'POST', '/api/visits/call/' + v.id); const disp = await call(R, 'GET', '/api/queue/display'); ok('queue display groups: ' + disp.groups.length);
  const reo = await call(S, 'GET', '/api/stock/reorder'); assert.ok(reo.length > 0); ok('purchase suggestions: ' + reo.length);
  await call(A, 'POST', '/api/save/medical_departments', { name: 'جلدی' }); await call(R, 'POST', '/api/save/doctors', { name: 'تست', title: 'دوکتور', department_id: 1, work_type: 'داکتر عمومی' }); ok('departments & doctors added');

  // expenses, withdrawals, reports
  await call(S, 'POST', '/api/save/expenses', { item: 'بل برق', category: 'بل برق', amount: 2000, by_whom: 'مصطفی' });
  await call(P, 'POST', '/api/save/withdrawals', { section: 'pharmacy', amount: 100, by_whom: 'mostafa' });
  const t = srv.ops.today();
  const days = await call(S, 'GET', `/api/reports/days?from=${t}&to=${t}`);
  const d0 = days[0];
  assert.equal(d0.ph_sales, 314.55); assert.equal(d0.reception, 450 - 50); assert.equal(d0.expenses, 2000); assert.equal(d0.wd_pharmacy, 100); assert.ok(d0.ipd > 0);
  ok(`daily: reception ${d0.reception}, pharmacy ${d0.ph_net} (profit ${d0.ph_profit}), lab ${d0.lab_total}, expenses ${d0.expenses}, cash left ${d0.cash_left}`);
  const pd = await call(P, 'GET', `/api/reports/days?from=${t}&to=${t}`); assert.equal(pd[0].expenses, undefined); ok('pharmacy gets only its own daily figures');
  const dash = await call(A, 'GET', '/api/reports/dashboard'); assert.ok(dash.stock.items > 0); ok('admin dashboard');
  const msales = await call(S, 'GET', `/api/reports/medicine-sales?from=${t}&to=${t}`); assert.equal(msales.length, 2); ok('medicine sales report');
  const sup = await call(S, 'GET', '/api/reports/suppliers'); assert.equal(sup[0].balance, 200); ok('supplier ledger balance 200');

  // v1.3: withdrawals by type — pharmacy factor payment from the drawer, lab personal / external tests, monthly account fields
  const openF = await call(P, 'GET', '/api/open-purchases'); assert.ok(openF.length > 0 && openF[0].balance >= 50); const f0 = openF[0];
  const wdF = await call(P, 'POST', '/api/save/withdrawals', { section: 'pharmacy', kind: 'factor', purchase_id: f0.id, amount: 50, by_whom: 'mostafa' });
  let pAfter = (await call(S, 'GET', '/api/open-purchases')).find(x => x.id === f0.id); assert.equal(r2(pAfter ? pAfter.balance : 0), r2(f0.balance - 50)); ok('pharmacy withdrawal for a factor is recorded as a factor payment');
  await assert.rejects(call(P, 'POST', '/api/save/withdrawals', { section: 'pharmacy', kind: 'factor', purchase_id: f0.id, amount: 999999 }), /بیشتر از باقی/); ok('factor withdrawal cannot exceed the factor balance');
  await assert.rejects(call(P, 'POST', '/api/save/withdrawals', { section: 'lab', kind: 'personal', amount: 10 }), /دواخانه فقط/); ok('pharmacy cannot take money from the lab');
  await call(R, 'POST', '/api/save/withdrawals', { section: 'lab', kind: 'personal', amount: 70, by_whom: 'mostafa' });
  await call(R, 'POST', '/api/save/withdrawals', { section: 'lab', kind: 'external', amount: 30, person: 'لابراتوار بیرونی', note: 'HbA1c ارسالی' });
  const d1 = (await call(S, 'GET', `/api/reports/days?from=${t}&to=${t}`))[0];
  assert.equal(d1.wd_ph_factor, 50); assert.equal(d1.wd_lab_personal, 70); assert.equal(d1.wd_lab_external, 30); assert.equal(d1.wd_ph_other, 100);
  ok(`withdrawals by type: pharmacy factor ${d1.wd_ph_factor}, other ${d1.wd_ph_other}; lab personal ${d1.wd_lab_personal}, external ${d1.wd_lab_external}`);
  const rd = (await call(R, 'GET', `/api/reports/days?from=${t}&to=${t}`))[0]; assert.equal(rd.wd_lab_external, 30); assert.equal(rd.ph_net, undefined); ok('reception sees the lab money and lab withdrawals, not the pharmacy');
  await call(P, 'POST', '/api/delete/withdrawals/' + wdF);
  pAfter = (await call(S, 'GET', '/api/open-purchases')).find(x => x.id === f0.id); assert.equal(r2(pAfter.balance), r2(f0.balance)); ok('deleting the withdrawal removes the factor payment');
  const dd = await call(R, 'GET', `/api/reports/doctor-daily?from=${t}&to=${t}`); assert.ok(dd.length > 0 && dd[0].turns > 0); ok(`doctor daily turns: ${dd.map(x => x.name + ' ' + x.turns + ' (last ' + x.last_turn + ')').join(', ')}`);
  const settingsNow = srv.db.allSettings ? srv.db.allSettings() : Object.fromEntries(srv.db.all('SELECT key, value FROM settings').map(r => [r.key, r.value])); assert.ok(/1 \/ day/.test(settingsNow.rx_frequencies) && /selected dates/.test(settingsNow.rx_duration_units) && !/روزانه/.test(settingsNow.rx_frequencies)); ok('prescription lists are in English (1 / day …, selected dates)');

  // ---- v1.4: staff, attendance, hourly leave, advance, payroll with carry-over
  const stf = (await call(R, 'POST', '/api/staff/save', { name: 'کارمند آزمایشی', code: 'T1', salary: 30000, work_start: '08:00', work_end: '16:00', work_days: '0123456', hire_date: '2020-01-01' })).id;
  const lastM = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); })();
  const lmFrom = lastM + '-01', lmTo = (() => { const [y, m] = lastM.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
  await call(R, 'POST', '/api/staff/check', { staff_id: stf, action: 'absent', date: lmFrom });
  const lv = await call(R, 'POST', '/api/staff/leave', { staff_id: stf, kind: 'hourly', date: lmTo, from_time: '07:00', to_time: '09:00', paid: 0 });
  assert.equal(lv.minutes, 60); ok('hourly leave is clipped to the working time (60 minutes)');
  await call(R, 'POST', '/api/staff/advance', { staff_id: stf, amount: 5000, month: lastM, source: 'reception' });
  await call(R, 'POST', '/api/staff/payroll/save', { staff_id: stf, month: lastM, from: lmFrom, to: lmTo, bonus: 1000 });
  const pr1 = (await call(R, 'GET', `/api/staff/payroll?month=${lastM}&from=${lmFrom}&to=${lmTo}`)).find(x => x.staff.id === stf).saved;
  assert.equal(pr1.base, 30000); assert.equal(pr1.absent_days, 1); assert.equal(pr1.advances, 5000);
  assert.equal(r2(pr1.deduction), r2(1000 + 60 * (1000 / 480))); assert.equal(r2(pr1.net), r2(30000 - pr1.deduction + 1000 - 5000));
  ok(`payroll: base ${pr1.base} − deduction ${pr1.deduction} + bonus 1000 − advance 5000 = ${pr1.net}`);
  await call(R, 'POST', '/api/staff/payroll/pay', { payroll_id: pr1.id, amount: 20000, source: '' });
  const cm = new Date().toISOString().slice(0, 7);
  const pr2 = (await call(A, 'GET', `/api/staff/payroll?month=${cm}&from=${cm}-01&to=${t}`)).find(x => x.staff.id === stf).calc;
  assert.equal(r2(pr2.carry_in), r2(pr1.net - 20000)); ok(`remaining of last month carried in: ${pr2.carry_in}`);
  await assert.rejects(call(P, 'GET', '/api/staff'), /دسترسی|اجازه|access/i); ok('pharmacy cannot open the staff pages');
  // ---- v1.4: lab QC Westgard and verification key
  const tst = (await call(L, 'GET', '/api/lab/catalog')).tests.find(x => x.result_type === 'numeric' && !x.is_panel);
  await call(L, 'POST', '/api/lab/qc/material', { test_id: tst.id, name: 'Ctrl', level: 'Normal', mean: 100, sd: 5 });
  const mat = (await call(L, 'GET', '/api/lab/qc'))[0];
  assert.equal((await call(L, 'POST', '/api/lab/qc/result', { material_id: mat.id, value: 102 })).rule, null);
  assert.equal((await call(L, 'POST', '/api/lab/qc/result', { material_id: mat.id, value: 117 })).rule, '1-3s'); ok('Westgard 1-3s rejects a control 3.4 SD away');
  const vr = await call(A, 'GET', '/api/verify?q=' + encodeURIComponent(walk.lab_code + ' ' + (await call(L, 'GET', '/api/lab/verify-key/' + walk.lab_code))));
  assert.equal(vr.found, true); assert.equal(vr.key_ok, true); ok('report verification key');

  // excel import
  const xl = process.argv[2];
  if (xl && fs.existsSync(xl)) {
    const sum = await call(S, 'POST', '/api/import/excel', { data: fs.readFileSync(xl).toString('base64'), name: path.basename(xl) });
    ok('excel import: ' + JSON.stringify(sum));
    const again = await call(S, 'POST', '/api/import/excel', { data: fs.readFileSync(xl).toString('base64') });
    assert.equal(again.purchases + again.expenses + again.daily, 0); ok('re-import skips duplicates');
  }
  // ---- v1.7: duplicate patients and merging
  const dupA = await call(R, 'POST', '/api/visits/create', { patient: { full_name: 'محمد کریم', father_name: 'عبدالله', sex: 'M', age_years: 40, phone: '0799 123 456', allergies: 'Penicillin' }, service_id: opd.id, doctor_id: drAbedi.id, fee: 300 });
  const dupB = await call(R, 'POST', '/api/visits/create', { patient: { full_name: 'محمدكريم', father_name: 'عبد الله', sex: 'M', age_years: 40, address: 'کابل، کارته ۳', allergies: 'Aspirin' }, service_id: opd.id, doctor_id: drAbedi.id, fee: 300 });
  assert.notEqual(dupA.patient_id, dupB.patient_id);
  const groups = await call(R, 'GET', '/api/patients/duplicates');
  const g = groups.find(x => x.patients.some(p => p.id === dupA.patient_id) && x.patients.some(p => p.id === dupB.patient_id));
  assert.ok(g, 'duplicate group found'); assert.equal(g.reason, 'name'); ok('duplicates: "محمد کریم / عبدالله" and "محمدكريم / عبد الله" found as the same name');
  await assert.rejects(call(P, 'GET', '/api/patients/duplicates'), /دسترسی/); ok('pharmacy cannot open duplicates');
  const pv = await call(R, 'GET', `/api/patients/merge-preview?keep=${dupA.patient_id}&drop=${dupB.patient_id}`);
  assert.equal(pv.move.visits, 1); assert.equal(pv.fill.address, 'کابل، کارته ۳'); ok('merge preview: 1 visit moves, empty address filled');
  const mg = await call(R, 'POST', '/api/patients/merge', { keep: dupA.patient_id, drop: dupB.patient_id });
  assert.equal(mg.moved.visits, 1);
  const kept = await call(R, 'GET', `/api/get/patients/${dupA.patient_id}`);
  assert.match(kept.allergies, /Penicillin/); assert.match(kept.allergies, /Aspirin/); assert.equal(kept.address, 'کابل، کارته ۳');
  assert.equal((await call(R, 'GET', `/api/patient-basic/${dupA.patient_id}`)).visits.length, 2);
  await assert.rejects(call(R, 'GET', `/api/patient-basic/${dupB.patient_id}`), /پیدا نشد/); ok('merge: visits moved, allergies joined, duplicate file removed');
  assert.ok(!(await call(R, 'GET', '/api/patients/duplicates')).some(x => x.patients.some(p => p.id === dupB.patient_id))); ok('merged pair no longer listed');
  // merge by code, and "different people" is remembered
  const twA = await call(R, 'POST', '/api/visits/create', { patient: { full_name: 'زهرا', father_name: 'حسن', sex: 'F', age_years: 20 }, service_id: opd.id, doctor_id: drAbedi.id, fee: 300 });
  const twB = await call(R, 'POST', '/api/visits/create', { patient: { full_name: 'زهرا', father_name: 'حسن', sex: 'F', age_years: 52 }, service_id: opd.id, doctor_id: drAbedi.id, fee: 300 });
  await call(R, 'POST', '/api/patients/duplicates/ignore', { ids: [twA.patient_id, twB.patient_id] });
  assert.ok(!(await call(R, 'GET', '/api/patients/duplicates')).some(x => x.patients.some(p => p.id === twB.patient_id))); ok('"different people" group hidden');
  const codeA = (await call(R, 'GET', `/api/get/patients/${twA.patient_id}`)).code, codeB = (await call(R, 'GET', `/api/get/patients/${twB.patient_id}`)).code;
  assert.equal((await call(R, 'GET', `/api/patients/merge-preview?keep_code=${codeA}&drop_code=${codeB.replace(/^\D+/, '')}`)).drop.id, twB.patient_id); ok('merge preview by code (prefix optional)');
  await assert.rejects(call(R, 'POST', '/api/patients/merge', { keep: twA.patient_id, drop: twA.patient_id }), /خودش/); ok('a patient cannot be merged with itself');

  // ---- v1.7: login lockout, sessions, health
  for (let i = 0; i < 5; i++) await assert.rejects(login('pharm', 'wrong', 'pharmacy'), /نادرست/);
  await assert.rejects(login('pharm', '1111', 'pharmacy'), /دقیقه/); ok('5 wrong passwords lock the user name for 5 minutes (even with the right password)');
  await login('stock', '1111', 'stock'); ok('other users are not locked');
  const ss = await call(A, 'GET', '/api/sessions');
  assert.ok(ss.some(x => x.mine)); assert.ok(!ss.some(x => 'token' in x)); ok(`sessions: ${ss.length} listed, tokens not exposed`);
  const lsess = ss.find(x => x.username === 'lab');
  await call(A, 'POST', '/api/sessions/end', { id: lsess.id });
  await assert.rejects(call(L, 'GET', '/api/me'), /وارد شوید/); ok('admin signs a computer out');
  await assert.rejects(call(R, 'GET', '/api/sessions'), /دسترسی/); ok('only the admin sees sessions');
  await call(A, 'POST', '/api/settings', { session_idle_days: '1' });
  const oldSid = require('crypto').createHash('sha256').update('old-session-token').digest('hex');
  srv.db.run("INSERT INTO sessions(token, user_id, station, device_id, last_seen, created_at) SELECT '" + oldSid + "', id, 'doctor', 'local', datetime('now','localtime','-3 days'), datetime('now','localtime','-3 days') FROM users WHERE username='dr'");
  await assert.rejects(call('old-session-token', 'GET', '/api/me'), /وارد شوید/);
  assert.equal(srv.db.scalar("SELECT COUNT(*) FROM sessions WHERE token=?", [oldSid]), 0); ok('a session idle longer than the limit is closed');
  await call(D, 'GET', '/api/me'); ok('a session in use stays open');
  const hl = await call(A, 'GET', '/api/system/health');
  assert.ok(hl.checks.find(c => c.key === 'integrity').level === 'good'); assert.ok(hl.checks.find(c => c.key === 'weak_pw').level === 'bad');
  ok(`health: ${hl.level}, ${hl.checks.length} checks, weak passwords found: ${hl.checks.find(c => c.key === 'weak_pw').detail}`);
  await assert.rejects(call(R, 'GET', '/api/system/health'), /دسترسی/); ok('only the admin sees system health');
  const sx = await fetch(base + '/..%2f..%2fpackage.json'); assert.notEqual(sx.status, 200);
  const st2 = await fetch(base + '/%E0%A4%A'); assert.equal(st2.status, 400); ok('static files: no path escape, bad URL → 400');

  // ---- v1.10: قرضه‌ها (medicine debts of staff and patients)
  {
    const thisM = new Date().toISOString().slice(0, 7);
    // staff: fixed 20% switched on, settles from the salary
    const sp = await call(P, 'POST', '/api/debts/person', { kind: 'staff', staff_id: stf, discount_pct: 20, auto_discount: 1 });
    assert.equal(sp.kind, 'staff'); assert.equal(sp.pay_mode, 'salary'); assert.equal(sp.discount_pct, 20);
    const cs = await call(P, 'POST', '/api/sales/create', { credit: true, debtor: { id: sp.id }, items: [{ medicine_id: para.id, qty: 10 }] });
    assert.equal(cs.subtotal, 65); assert.equal(cs.net, 52); assert.equal(cs.paid, 0); assert.equal(cs.pay_method, 'credit'); assert.equal(cs.debtor.balance, 52);
    ok('credit sale to a staff member: fixed 20% applied automatically, 52 owed, nothing paid');
    const cs2 = await call(P, 'POST', '/api/sales/create', { credit: true, debtor: { id: sp.id }, debtor_discount: false, discount_pct: 0, items: [{ medicine_id: para.id, qty: 2 }] });
    assert.equal(cs2.net, 13); ok('the fixed % can be switched off for one sale');
    const pend = await call(R, 'GET', '/api/cashier/pending');
    assert.ok(!pend.sales.some(x => x.id === cs.id || x.id === cs2.id)); ok('credit sales are not waiting at the cashier');
    let pp = await call(R, 'GET', '/api/debts/person/' + sp.id);
    assert.equal(pp.person.balance, 65); assert.equal(pp.sales.length, 2);
    // salary deduction 40 for this month + discount 5
    await assert.rejects(call(R, 'POST', '/api/debts/settle', { debtor_id: sp.id, amount: 70, method: 'cash' }), /بیشتر/); ok('cannot pay more than the debt');
    const st1 = await call(R, 'POST', '/api/debts/settle', { debtor_id: sp.id, amount: 40, method: 'salary', salary_month: thisM, discount: 5 });
    assert.equal(st1.balance, 20);
    const adv = (await call(R, 'GET', `/api/staff/advances?staff_id=${stf}&month=${thisM}`)).find(a => a.source === 'debt');
    assert.equal(adv.amount, 40); ok('40 deducted from this month\'s salary (staff advance), 5 discount → 20 left');
    await assert.rejects(call(R, 'POST', '/api/staff/advance-del/' + adv.id), /قرضه/); ok('the salary deduction can only be undone from «قرضه‌ها»');
    const s1 = await call(P, 'GET', '/api/sales/' + cs.id); assert.equal(s1.paid, 40); assert.equal(s1.net, 52 - 5 + 0); assert.equal(s1.discount, 13 + 5);
    ok('oldest sale settled first: paid 40, its price lowered by the 5 discount');
    const day = await call(R, 'GET', `/api/cashier/day?from=${t}&to=${t}`);
    if (day) { assert.ok(!day.payments.filter(x => x.method !== 'salary').some(x => x.note && /کسر از معاش/.test(x.note))); }
    // undo newest first
    const moves = pp = await call(R, 'GET', '/api/debts/person/' + sp.id);
    const disc = moves.moves.find(m => m.type === 'discount'), sal = moves.moves.find(m => m.type === 'salary');
    await assert.rejects(call(R, 'POST', '/api/debts/undo/' + sal.id), /بعدی/); ok('undo goes newest first');
    await call(R, 'POST', '/api/debts/undo/' + disc.id); await call(R, 'POST', '/api/debts/undo/' + sal.id);
    assert.equal((await call(R, 'GET', '/api/debts/person/' + sp.id)).person.balance, 65);
    assert.ok(!(await call(R, 'GET', `/api/staff/advances?staff_id=${stf}&month=${thisM}`)).some(a => a.source === 'debt')); ok('undo restores the debt, the sale and the salary');

    // patient: an open cashier bill moved to debts, a manual old debt, cash + percent discount
    const walk = await call(P, 'POST', '/api/sales/create', { patient_name: 'احمد', items: [{ medicine_id: para.id, qty: 4 }] });
    assert.ok((await call(R, 'GET', '/api/cashier/pending')).sales.some(x => x.id === walk.id));
    const att = await call(R, 'POST', '/api/debts/attach-sale', { sale_id: walk.id, debtor: { kind: 'patient', name: 'احمد ولد کریم', phone: '0700000000' } });
    assert.ok(!(await call(R, 'GET', '/api/cashier/pending')).sales.some(x => x.id === walk.id)); ok('an open cashier bill is moved to a patient\'s debts');
    await call(R, 'POST', '/api/debts/manual', { debtor_id: att.debtor, amount: 500, date: t, note: 'از کتابچه قدیمی' });
    let pd = (await call(R, 'GET', '/api/debts/person/' + att.debtor)).person;
    assert.equal(pd.balance, 526); assert.equal(pd.kind, 'patient'); ok('manual old debt 500 + sale 26 = 526');
    await assert.rejects(call(P, 'POST', '/api/debts/settle', { debtor_id: att.debtor, amount: 100, method: 'cash' }), /صندوق پذیرش/); ok('central cashier: pharmacy cannot take cash for debts');
    await assert.rejects(call(R, 'POST', '/api/debts/settle', { debtor_id: att.debtor, amount: 100, method: 'salary', salary_month: thisM }), /کارمندان/); ok('salary deduction only for staff');
    const before = (await call(R, 'GET', `/api/cashier/day?from=${t}&to=${t}`));
    const r3 = await call(R, 'POST', '/api/debts/settle', { debtor_id: att.debtor, amount: 300, method: 'cash', discount_pct: 10 });
    assert.equal(r3.discount, 52.6); assert.equal(r3.balance, r2(526 - 300 - 52.6)); ok(`cash 300 + 10% discount (52.6) → ${r3.balance} left`);
    const after = (await call(R, 'GET', `/api/cashier/day?from=${t}&to=${t}`));
    if (before && after) { assert.equal(r2(after.totals.sale - before.totals.sale), 300); ok('the 300 cash is in today\'s accounts (pharmacy)'); }
    const list = await call(R, 'GET', '/api/debts?kind=patient&open=1'); assert.ok(list.some(x => x.id === att.debtor && x.balance === r3.balance));
    const tot = await call(A, 'GET', '/api/debts/totals'); assert.ok(tot.open >= 65 + r3.balance - 0.01); ok(`totals: ${tot.open} open, staff ${tot.staff}, patients ${tot.patient}`);
    await call(R, 'POST', '/api/debts/person', { kind: 'staff', staff_id: stf, discount_pct: 10, auto_discount: 1, credit_limit: 70 });
    await assert.rejects(call(P, 'POST', '/api/sales/create', { credit: true, debtor: { id: sp.id }, items: [{ medicine_id: para.id, qty: 5 }] }), /سقف/); ok('credit limit stops new credit sales');
    await assert.rejects(call(D, 'GET', '/api/debts'), /دسترسی/); ok('the doctor cannot open «قرضه‌ها»');
  }

  // ---- v1.11: the Stock station keeps money and stock, but sees no patient medical data
  {
    for (const u of ['/api/list/patients', '/api/get/patients/1', '/api/list/prescriptions', '/api/rx/' + enc.rx.rx_code, '/api/patient-file/1', '/api/encounter/1', '/api/verify?q=x'])
      await assert.rejects(call(S, 'GET', u), /طبی|دسترسی/, 'stock must not open ' + u);
    ok('stock: patient list, prescriptions, patient files and lab reports are closed');
    const lr = await call(S, 'GET', '/api/list/lab_requests?limit=5');
    assert.ok(lr.length && lr.every(x => !('tests' in x) && !('clinical_notes' in x) && !('note' in x) && 'net' in x && 'full_name' in x));
    const vs = await call(S, 'GET', '/api/list/visits?limit=5'); assert.ok(vs.every(x => !('weight' in x) && 'fee' in x));
    const pend = await call(S, 'GET', '/api/cashier/pending'); assert.ok(JSON.stringify(pend).indexOf('"tests"') < 0);
    const day = await call(S, 'GET', `/api/cashier/day?from=${t}&to=${t}`); assert.ok(day.totals.all > 0);
    ok('stock: money lists keep names and amounts; test names, notes, weight… removed');
    const cat = await call(S, 'GET', '/api/lab/catalog'); assert.ok(Array.isArray(cat.tests) && cat.tests.length > 10); ok('stock: the lab test catalog (not patient data) stays complete');
    const pl = await call(R, 'GET', '/api/list/patients?limit=1'); assert.ok('allergies' in pl[0]); ok('reception still sees the full patient record');
  }

  const net = await call(A, 'GET', '/api/network'); ok('network info: ' + net.addresses.map(a => a.address).join(','));
  await srv.close();
  console.log('ALL TESTS PASSED');
})().catch(async e => { console.error('FAILED:', e.stack || e); try { await srv?.close(); } catch (_) { } process.exit(1); });
