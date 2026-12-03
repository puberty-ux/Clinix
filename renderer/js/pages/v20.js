/* v1.10: قرضه‌ها — people who owe medicine money, in two parts: personnel (staff) and patients.
   Sale on credit from the pharmacy, manual (old) debts, settle by cash / from the salary / with a discount,
   and a fixed discount % per person that can be switched on or off. Loaded after v19.js. */
'use strict';

const DEBT_KIND = { staff: 'پرسونل', patient: 'مریضان' };
const DEBT_MOVE = { manual: ['قرضه دستی', 'warn'], payment: ['پرداخت نقد', 'good'], salary: ['کسر از معاش', 'info'], discount: ['تخفیف', 'violet'] };
const debtMonths = () => (typeof monthChoices === 'function' ? monthChoices(4) : [{ key: today().slice(0, 7), label: today().slice(0, 7) }]);

// ---------------------------------------------------------------- menu: pharmacy + reception stations; admin: a tab of «صندوق و حسابات»
(() => {
  const at = NAV.findIndex(n => n[0] === 'sales');
  NAV.splice(at < 0 ? NAV.length - 1 : at + 1, 0, ['debts', 'قرضه‌ها (پرسونل و مریضان)', 'wallet', ['pharmacy', 'reception'], 'pharmacy']);
  NAV_SHORT.debts = 'قرضه‌ها';
  if (typeof HUBS !== 'undefined') {
    const money = HUBS.find(h => h[0] === 'a-money');
    if (money) { money[5].splice(1, 0, ['debts', 'قرضه‌ها']); HUB_OF.debts = 'a-money'; }
  }
})();

// ---------------------------------------------------------------- person picker (staff / patient), used everywhere
// pick(p): p = { debtor: {id} | {kind, staff_id} | {kind, patient_id} | {kind:'patient', name, phone}, name, balance, discount_pct, auto_discount, kind }
function debtPickerHTML(id, kind = 'patient') {
  return `<div class="dpk" id="${id}"><div class="segBtns" data-dk>${Object.entries(DEBT_KIND).map(([k, v]) => `<button type="button" data-k="${k}" class="${k === kind ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div class="searchBox"><input data-dq placeholder="${kind === 'staff' ? 'نام کارمند…' : 'نام، کد یا تلفن مریض…'}" autocomplete="off"></div><div data-dsel></div></div>`;
}
function bindDebtPicker(root, id, pick, { kind = 'patient' } = {}) {
  const box = $('#' + id, root); let k = kind, chosen = null;
  const input = $('[data-dq]', box), sel = $('[data-dsel]', box);
  const show = (p) => {
    chosen = p;
    sel.innerHTML = p ? `<div class="dpkSel"><b>${esc(p.name)}</b>${p.sub ? `<small class="muted">${esc(p.sub)}</small>` : ''}
      ${p.balance > 0.001 ? pill('قرضه فعلی ' + money(p.balance), 'warn') : ''}${p.auto_discount && p.discount_pct ? pill(`تخفیف ثابت ${fmtNum(p.discount_pct)}٪`, 'violet') : ''}
      <button type="button" class="btn sm ghost" data-dclear>${icon('x', 12)} تغییر</button></div>` : '';
    input.closest('.searchBox').classList.toggle('hidden', !!p);
    $('[data-dclear]', sel)?.addEventListener('click', () => { show(null); pick(null); input.value = ''; input.focus(); });
  };
  $('[data-dk]', box).onclick = (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return; k = b.dataset.k;
    $$('[data-dk] button', box).forEach(x => x.classList.toggle('on', x === b));
    input.placeholder = k === 'staff' ? 'نام کارمند…' : 'نام، کد یا تلفن مریض…'; show(null); pick(null); input.value = ''; input.focus();
  };
  input.addEventListener('focus', () => input.dispatchEvent(new Event('input')));   // show the list at once
  autocomplete(input, {
    min: 0,
    fetch: async (q) => {
      const r = await API.get('/api/debts/people', { kind: k, q });
      const rows = [...r.debtors.map(d => ({ t: 'd', name: d.name, sub: k === 'staff' ? (d.staff_position || '') : [d.patient_code, d.phone].filter(Boolean).join(' · '), balance: d.balance, discount_pct: d.discount_pct, auto_discount: d.auto_discount, debtor: { id: d.id }, kind: k })),
        ...r.extra.map(x => ({ t: 'x', name: x.name, sub: k === 'staff' ? (x.position || 'کارمند') : [x.patient_code, x.father_name ? 'ولد ' + x.father_name : '', x.phone].filter(Boolean).join(' · '), balance: 0, debtor: k === 'staff' ? { kind: 'staff', staff_id: x.staff_id } : { kind: 'patient', patient_id: x.patient_id }, kind: k }))];
      if (k === 'patient' && q.trim().length > 1 && !rows.some(x => x.name === q.trim())) rows.push({ t: 'n', name: q.trim(), sub: 'شخص جدید (ثبت نشده)', balance: 0, debtor: { kind: 'patient', name: q.trim() }, kind: k });
      if (k === 'staff' && !rows.length) rows.push({ t: 'none', name: 'کارمندی پیدا نشد', sub: 'کارمندان در «کارمندان و معاشات» ثبت می‌شوند', kind: k });
      return rows;
    },
    render: (x) => `<span class="nm">${x.t === 'n' ? icon('plus', 13) + ' ' : ''}${esc(x.name)} <small class="muted">${esc(x.sub || '')}</small></span>${x.balance > 0.001 ? `<small class="neg">قرضه ${money(x.balance)}</small>` : ''}${x.t === 'd' && x.auto_discount && x.discount_pct ? `<small class="pos">${fmtNum(x.discount_pct)}٪</small>` : ''}`,
    pick: async (x) => {
      if (x.t === 'none') return;
      if (x.t === 'n') { const ph = await promptDlg('شخص جدید', { label: `تلفن «${x.name}» (اختیاری)` }); if (ph === null) return; x.debtor.phone = ph || ''; }
      show(x); pick(x);
    }
  });
  return { get: () => chosen, set: (p) => { show(p); pick(p); }, kind: () => k,
    setKind: (nk) => { const b = $(`[data-dk] [data-k="${nk}"]`, box); if (b && nk !== k) b.click(); } };
}

// ---------------------------------------------------------------- main page
Pages.debts = {
  async render(view, params = {}) {
    let tab = params.kind === 'staff' || params.kind === 'patient' ? params.kind : 'staff', rows = [], all = [];
    const canCash = !(App.user.role === 'pharmacy' && (App.settings.cashier_mode || 'central') === 'central');
    view.innerHTML = `<div class="pageHead"><div><h1>قرضه‌ها</h1><p>کسانی که پول دوا را بعداً می‌پردازند. فروش به قرض از صفحه فروش دواخانه ثبت می‌شود؛ قرضه‌های قدیمی دفتر را با «قرضه دستی» وارد کنید.</p></div>
      <div class="toolbar"><button class="btn" data-act="manual">${icon('plus')} قرضه دستی</button><button class="btn" data-act="person">${icon('user')} شخص جدید</button></div></div>
      <div class="grid g4" id="dbK"></div>
      <div class="tabs" id="dbT" style="margin-top:14px"></div>
      <div class="filterBar"><label class="field grow"><span>جستجو</span><input id="dbQ" placeholder="نام، تلفن، کد مریض…"></label>
        <label class="field"><span>نمایش</span><select id="dbOpen">${opt([['1', 'فقط قرضه‌دارها'], ['0', 'همه']], '1')}</select></label></div>
      <div class="card"><div class="tableWrap"><table class="t"><thead><tr><th>نام</th><th id="dbCol"></th><th>مجموع گرفته</th><th>پرداخت</th><th>تخفیف</th><th>قرضه باقی</th><th>قدیمی‌ترین</th><th>تخفیف ثابت</th><th></th></tr></thead><tbody id="dbB"></tbody></table></div>
      <div class="sum" id="dbS"></div></div>`;
    const draw = () => {
      const q = $('#dbQ', view).value.trim().toLowerCase(), open = $('#dbOpen', view).value === '1';
      rows = all.filter(d => d.kind === tab && (!open || d.balance > 0.001) && (!q || [d.name, d.phone, d.patient_code, d.father_name].some(x => String(x || '').toLowerCase().includes(q))))
        .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
      const cnt = (k) => all.filter(d => d.kind === k && d.balance > 0.001).length;
      $('#dbT', view).innerHTML = Object.entries(DEBT_KIND).map(([k, v]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${icon(k === 'staff' ? 'users' : 'user', 14)} ${v} <small>${cnt(k)}</small></button>`).join('');
      $('#dbCol', view).textContent = tab === 'staff' ? 'وظیفه' : 'کد / تلفن';
      $('#dbB', view).innerHTML = rows.map(d => `<tr class="clickable" data-id="${d.id}"><td><b>${esc(d.name)}</b>${d.father_name ? ` <small class="muted">ولد ${esc(d.father_name)}</small>` : ''}${d.active ? '' : ' ' + pill('بسته', '')}</td>
        <td class="small">${tab === 'staff' ? esc(d.staff_position || '') : `${d.patient_code ? `<span class="codeTag">${esc(d.patient_code)}</span> ` : ''}<span class="ltr">${esc(d.phone || '')}</span>`}</td>
        <td>${money(d.taken)}</td><td class="pos">${money(d.paid_cash + d.paid_salary)}${d.paid_salary ? `<small class="muted" style="display:block">معاش ${money(d.paid_salary)}</small>` : ''}</td><td>${d.discounted ? money(d.discounted) : ''}</td>
        <td class="money ${d.balance > 0.001 ? 'neg' : ''}"><b>${money(d.balance)}</b></td>
        <td class="small">${d.oldest ? `${fmtDate(d.oldest)} ${d.days > 30 ? pill(d.days + ' روز', 'bad') : `<span class="muted">${d.days} روز</span>`}` : '—'}</td>
        <td>${d.discount_pct ? pill(`${fmtNum(d.discount_pct)}٪ ${d.auto_discount ? 'روشن' : 'خاموش'}`, d.auto_discount ? 'violet' : '') : '<span class="muted">—</span>'}</td>
        <td class="nowrap">${d.balance > 0.001 ? `<button class="btn sm success" data-act="settle" data-id="${d.id}">${icon('cash', 13)} تسویه</button>` : ''}</td></tr>`).join('')
        || emptyRow(9, open ? `${DEBT_KIND[tab]} قرضه‌دار وجود ندارد ✓` : 'کسی ثبت نشده');
      const sum = (f) => rows.reduce((a, d) => a + (d[f] || 0), 0);
      $('#dbS', view).innerHTML = `<span>تعداد: <b>${rows.length}</b></span><span>مجموع قرضه: <b class="neg">${money(sum('balance'))}</b></span><span>پرداخت شده: <b class="pos">${money(sum('paid_cash') + sum('paid_salary'))}</b></span><span>تخفیف داده شده: <b>${money(sum('discounted'))}</b></span>`;
    };
    const load = async () => {
      all = await API.get('/api/debts');
      const open = all.filter(d => d.balance > 0.001), s = (k) => open.filter(d => d.kind === k).reduce((a, d) => a + d.balance, 0);
      $('#dbK', view).innerHTML = kpi('مجموع قرضه‌ها', money(s('staff') + s('patient')), { ic: 'wallet', cls: 'bad', sub: `${open.length} نفر` })
        + kpi('پرسونل', money(s('staff')), { ic: 'users', cls: 'info', sub: `${open.filter(d => d.kind === 'staff').length} نفر` })
        + kpi('مریضان', money(s('patient')), { ic: 'user', cls: 'warn', sub: `${open.filter(d => d.kind === 'patient').length} نفر` })
        + kpi('بیش از ۳۰ روز', open.filter(d => d.days > 30).length, { ic: 'clock', cls: open.some(d => d.days > 30) ? 'bad' : 'good', sub: 'نفر' });
      draw();
    };
    $('#dbT', view).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; draw(); } };
    $('#dbQ', view).addEventListener('input', debounce(draw, 150)); $('#dbOpen', view).onchange = draw;
    $('#dbB', view).addEventListener('click', (e) => { if (e.target.closest('[data-act]')) return; const tr = e.target.closest('tr[data-id]'); if (tr) debtPersonDlg(Number(tr.dataset.id), load).catch(errToast); });
    actions(view, {
      settle: (b) => debtSettleDlg(Number(b.dataset.id), load, { canCash }).catch(errToast),
      manual: () => debtManualDlg(null, load, tab).catch(errToast),
      person: () => debtNewPersonDlg(tab, load).catch(errToast)
    });
    await load(); this._load = debounce(load, 300);
    if (params.person) debtPersonDlg(Number(params.person), load).catch(errToast);
  },
  onEvent(m) { if (this._load && /^(debt|sale)/.test(m.type)) this._load(); }
};

// ---------------------------------------------------------------- one person: account, settings, history
async function debtPersonDlg(id, after) {
  const canCash = !(App.user.role === 'pharmacy' && (App.settings.cashier_mode || 'central') === 'central');
  const r = await API.get('/api/debts/person/' + id); const p = r.person;
  const staff = p.kind === 'staff';
  const m = modal({ title: `${icon(staff ? 'users' : 'user', 18)} ${esc(p.name)} <small class="muted">${DEBT_KIND[p.kind]}</small>`, size: 'wide', onClose: () => after && after(), body: `
    <div class="grid g4">${kpi('قرضه باقی', money(p.balance), { ic: 'wallet', cls: p.balance > 0.001 ? 'bad' : 'good' })}${kpi('مجموع گرفته', money(p.taken), { ic: 'pill', sub: `${p.sales} فروش` })}
      ${kpi('پرداخت شده', money(p.paid_cash + p.paid_salary), { ic: 'cash', cls: 'good', sub: p.paid_salary ? `از معاش ${money(p.paid_salary)}` : '' })}${kpi('تخفیف داده شده', money(p.discounted), { ic: 'receipt', cls: 'info' })}</div>
    <div class="dbActs"><button class="btn success" data-a="settle" ${p.balance > 0.001 ? '' : 'disabled'}>${icon('cash', 15)} تسویه / پرداخت</button><button class="btn" data-a="manual">${icon('plus', 15)} قرضه دستی</button><button class="btn" data-a="print">${icon('print', 15)} چاپ صورت حساب</button></div>
    <div class="grid g-21">
      <div><h3 class="dbH">فروشات به قرض</h3><div class="tableWrap"><table class="t"><thead><tr><th>تاریخ</th><th>کد</th><th>اقلام</th><th>خالص</th><th>پرداخت</th><th>باقی</th><th></th></tr></thead><tbody>
        ${r.sales.map(s => `<tr><td>${fmtDate(s.date)}</td><td class="codeTag">${esc(s.sale_code)}</td><td class="small en">${esc(s.items || '')}${s.item_count > 4 ? ' …' : ''}</td><td>${money(s.net - s.returned)}${s.discount ? `<small class="muted" style="display:block">تخفیف ${money(s.discount)}</small>` : ''}</td>
          <td class="pos">${s.paid ? money(s.paid) : ''}</td><td class="${s.balance > 0.001 ? 'neg' : ''}"><b>${money(s.balance)}</b></td>
          <td class="nowrap"><button class="btn sm ghost" data-sale="${s.id}">${icon('receipt', 12)}</button>${!s.paid ? ` <button class="btn sm ghost" data-detach="${s.id}" title="برگرداندن به صندوق">${icon('arrow', 12)}</button>` : ''}</td></tr>`).join('') || emptyRow(7, 'فروش به قرض نیست')}
        </tbody></table></div>
        <h3 class="dbH">تاریخچه</h3><div class="tableWrap"><table class="t"><thead><tr><th>تاریخ</th><th>نوع</th><th>مبلغ</th><th>توضیح</th><th>توسط</th><th></th></tr></thead><tbody>
        ${r.moves.map(x => `<tr class="${x.undone_at ? 'undone' : ''}"><td>${fmtDate(x.date)} <small class="muted">${fmtTime(x.created_at)}</small></td><td>${statusPill(DEBT_MOVE, x.type)}</td>
          <td class="${x.type === 'manual' ? 'neg' : 'pos'}">${money(x.amount)}${x.type === 'manual' && (x.paid || x.discount) && !x.undone_at ? `<small class="muted" style="display:block">باقی ${money(x.amount - x.paid - x.discount)}</small>` : ''}</td>
          <td class="small">${x.type === 'salary' ? `معاش ${esc(x.salary_month || '')} · ` : ''}${esc(x.note || '')}${x.undone_at ? ' — <b>برگردانده شد</b>' : ''}</td><td class="small">${esc(x.user_name || '')}</td>
          <td>${x.undone_at ? '' : `<button class="btn sm ghost" data-undo="${x.id}" title="برگرداندن">${icon('refresh', 12)}</button>`}</td></tr>`).join('') || emptyRow(6, 'هنوز ثبتی نیست')}
        </tbody></table></div></div>
      <div class="card dbSet"><h3 class="dbH" style="margin-top:0">${icon('settings', 15)} تنظیمات این شخص</h3>
        <label class="swRow"><span><b>تخفیف ثابت</b><small>هنگام فروش به قرض خودبه‌خود حساب شود (در هر فروش می‌شود خاموشش کرد)</small></span><input type="checkbox" id="psAuto" ${p.auto_discount ? 'checked' : ''}></label>
        <label class="field"><span>فیصدی تخفیف ثابت ٪</span><input type="number" id="psPct" min="0" max="100" value="${p.discount_pct || 0}"></label>
        ${staff ? `<label class="field"><span>طریقه معمول تسویه</span><select id="psMode">${opt([['salary', 'کسر از معاش'], ['cash', 'نقد']], p.pay_mode)}</select></label>` : ''}
        <label class="field"><span>سقف قرضه (۰ = بدون سقف)</span><input type="number" id="psLim" min="0" value="${p.credit_limit || 0}"></label>
        <label class="field"><span>تلفن</span><input id="psPh" class="ltr" value="${esc(p.phone || '')}"></label>
        <label class="field"><span>یادداشت</span><input id="psNote" value="${esc(p.note || '')}"></label>
        <label class="swRow"><span><b>حساب باز است</b><small>اگر بسته باشد، فروش به قرض جدید ثبت نمی‌شود</small></span><input type="checkbox" id="psAct" ${p.active ? 'checked' : ''}></label>
        <button class="btn primary" data-a="save">${icon('check', 14)} ذخیره تنظیمات</button></div>
    </div>` });
  const el = m.el, refresh = () => { m.el.remove(); debtPersonDlg(id, after).catch(errToast); };
  el.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    try {
      if (a === 'settle') return debtSettleDlg(id, refresh, { canCash });
      if (a === 'manual') return debtManualDlg(p, refresh);
      if (a === 'print') return previewDoc(debtStatementHTML(r), { size: 'A4', title: 'صورت حساب قرضه — ' + p.name });
      if (a === 'save') return busy(e.target.closest('button'), async () => {
        await API.post('/api/debts/person', { id, auto_discount: $('#psAuto', el).checked, discount_pct: $('#psPct', el).value, pay_mode: $('#psMode', el)?.value, credit_limit: $('#psLim', el).value, phone: $('#psPh', el).value, note: $('#psNote', el).value, active: $('#psAct', el).checked });
        toast('ذخیره شد', 'good');
      });
      const sl = e.target.closest('[data-sale]'); if (sl) { const s = await API.get('/api/sales/' + sl.dataset.sale); return typeof salePreview === 'function' ? salePreview(s) : previewDoc(saleReceiptsHTML(s), { size: 'receipt', title: s.sale_code }); }
      const dt = e.target.closest('[data-detach]'); if (dt) { if (!await confirmDlg('این فروش از قرضه‌ها بیرون شود و برای پرداخت به صندوق برگردد؟')) return; await API.post('/api/debts/detach-sale', { sale_id: Number(dt.dataset.detach) }); toast('به صندوق برگشت', 'good'); return refresh(); }
      const un = e.target.closest('[data-undo]'); if (un) { if (!await confirmDlg('این ثبت برگردانده شود؟ (پرداخت، کسر معاش یا تخفیف آن لغو می‌شود)', { danger: true, okText: 'برگرداندن' })) return; await API.post('/api/debts/undo/' + un.dataset.undo); toast('برگردانده شد', 'good'); return refresh(); }
    } catch (err) { errToast(err); }
  });
}

// ---------------------------------------------------------------- settle: cash / from salary + discount (amount or %)
async function debtSettleDlg(id, after, { canCash = true } = {}) {
  const r = await API.get('/api/debts/person/' + id); const p = r.person, staff = p.kind === 'staff';
  const bal = p.balance;
  const defMethod = staff && (p.pay_mode === 'salary' || !canCash) ? 'salary' : 'cash';
  const m = modal({ title: `تسویه قرضه — ${esc(p.name)}`, body: `
    <div class="dbBal"><span>قرضه فعلی</span><b>${money(bal)} ${currency()}</b></div>
    <div class="stack">
      <div class="field"><span>طریقه پرداخت</span><div class="segBtns" id="stM">
        <button type="button" data-m="cash" class="${defMethod === 'cash' ? 'on' : ''}" ${canCash ? '' : 'disabled title="پول نقد در صندوق پذیرش گرفته می‌شود"'}>${icon('cash', 14)} نقد</button>
        ${staff ? `<button type="button" data-m="salary" class="${defMethod === 'salary' ? 'on' : ''}">${icon('users', 14)} کسر از معاش</button>` : ''}
        <button type="button" data-m="none">فقط تخفیف</button></div></div>
      <label class="field" id="stMonth" ${defMethod === 'salary' ? '' : 'hidden'}><span>از معاش کدام ماه</span><select id="stMo">${opt(debtMonths().map(x => [x.key, x.label]), today().slice(0, 7))}</select></label>
      <label class="field" id="stAmtBox"><span>مبلغ پرداخت</span><input type="number" id="stAmt" min="0" value="${bal}"></label>
      <div class="field"><span>تخفیف</span><div class="bar"><select id="stDk" style="width:auto">${opt([['amt', 'مبلغ'], ['pct', 'فیصدی ٪']], 'amt')}</select><input type="number" id="stD" min="0" value="" placeholder="۰"></div>
        <div class="bar" style="margin-top:6px">${[5, 10, 20].map(x => `<button type="button" class="btn sm ghost" data-q="${x}">${x}٪</button>`).join('')}${p.discount_pct ? `<button type="button" class="btn sm ghost" data-q="${p.discount_pct}">تخفیف ثابت ${fmtNum(p.discount_pct)}٪</button>` : ''}<button type="button" class="btn sm ghost" data-rest>باقی را تخفیف بده</button></div></div>
      <label class="field"><span>یادداشت</span><input id="stNote"></label>
      <div class="dbCalc" id="stSum"></div>
    </div>`, foot: `<button class="btn primary" id="stOk">${icon('check', 14)} ثبت</button><button class="btn" data-close>انصراف</button>` });
  const el = m.el; let method = defMethod;
  const disc = () => { const v = Number($('#stD', el).value) || 0; return $('#stDk', el).value === 'pct' ? r2(bal * Math.min(100, v) / 100) : r2(v); };
  const amt = () => method === 'none' ? 0 : Math.max(0, Number($('#stAmt', el).value) || 0);
  const calc = () => {
    const d = disc(), a = amt(), left = r2(bal - a - d);
    $('#stSum', el).innerHTML = `<span>${method === 'salary' ? 'کسر از معاش' : method === 'cash' ? 'پرداخت نقد' : 'پرداخت'}: <b>${money(a)}</b></span><span>تخفیف: <b>${money(d)}</b></span>
      <span class="${left < -0.001 ? 'neg' : ''}">باقی بعد از این: <b>${money(left)}</b></span>${left < -0.001 ? '<span class="neg">مجموع از قرضه بیشتر است</span>' : ''}`;
    $('#stOk', el).disabled = left < -0.001 || (a <= 0 && d <= 0);
  };
  $('#stM', el).onclick = (e) => {
    const b = e.target.closest('[data-m]'); if (!b || b.disabled) return; method = b.dataset.m;
    $$('#stM button', el).forEach(x => x.classList.toggle('on', x === b));
    $('#stMonth', el).hidden = method !== 'salary'; $('#stAmtBox', el).hidden = method === 'none';
    if (method === 'none' && !$('#stD', el).value) { $('#stDk', el).value = 'amt'; $('#stD', el).value = bal; }
    calc();
  };
  el.addEventListener('click', (e) => {
    const q = e.target.closest('[data-q]'); if (q) { $('#stDk', el).value = 'pct'; $('#stD', el).value = q.dataset.q; const d = disc(); if (method !== 'none') $('#stAmt', el).value = r2(bal - d); calc(); }
    if (e.target.closest('[data-rest]')) { $('#stDk', el).value = 'amt'; $('#stD', el).value = r2(Math.max(0, bal - amt())); calc(); }
  });
  ['#stAmt', '#stD', '#stDk'].forEach(s => $(s, el).addEventListener('input', calc));
  if (method !== 'cash' && !canCash && !staff) { method = 'none'; $('#stM [data-m="none"]', el).click(); }
  calc();
  $('#stOk', el).onclick = () => busy($('#stOk', el), async () => {
    const res = await API.post('/api/debts/settle', { debtor_id: id, method: method === 'salary' ? 'salary' : 'cash', amount: amt(), discount: disc(), salary_month: method === 'salary' ? $('#stMo', el).value : undefined, note: $('#stNote', el).value });
    toast(`ثبت شد — قرضه باقی: ${money(res.balance)}`, 'good'); m.close(); after && after();
  });
}

// ---------------------------------------------------------------- manual debt (e.g. from the old notebook)
async function debtManualDlg(person, after, kind = 'patient') {
  let chosen = person ? { debtor: { id: person.id }, name: person.name } : null;
  const m = modal({ title: 'قرضه دستی', body: `<p class="muted small" style="margin-top:0;line-height:1.9">برای قرضه‌هایی که در سیستم فروخته نشده‌اند، مثلاً قرضه‌های دفتر قدیمی. این مبلغ به فروش امروز دواخانه اضافه نمی‌شود؛ وقتی پرداخت شود در حسابات روز (دواخانه) دیده می‌شود.</p>
    <div class="stack">${person ? `<div class="dpkSel"><b>${esc(person.name)}</b><small class="muted">${DEBT_KIND[person.kind]}</small></div>` : debtPickerHTML('mdP', kind)}
    <label class="field"><span>مبلغ قرضه</span><input type="number" id="mdA" min="0"></label>
    <label class="field"><span>تاریخ</span>${dateInput('mdD', today(), 'id="mdD"')}</label>
    <label class="field"><span>شرح</span><input id="mdN" placeholder="مثلاً: قرضه دفتر قدیمی / دوای ماه گذشته"></label></div>`,
    foot: `<button class="btn primary" id="mdOk">${icon('check', 14)} ثبت قرضه</button><button class="btn" data-close>انصراف</button>` });
  if (!person) bindDebtPicker(m.el, 'mdP', (x) => { chosen = x; }, { kind });
  $('#mdOk', m.el).onclick = () => busy($('#mdOk', m.el), async () => {
    if (!chosen) throw new Error('شخص را انتخاب کنید');
    const r = await API.post('/api/debts/manual', { debtor: chosen.debtor, amount: $('#mdA', m.el).value, date: dateOf($('#mdD', m.el)), note: $('#mdN', m.el).value });
    toast(`ثبت شد — قرضه «${chosen.name}»: ${money(r.balance)}`, 'good'); m.close(); after && after();
  });
}

// ---------------------------------------------------------------- new person (with a fixed discount from the start)
async function debtNewPersonDlg(kind, after) {
  let chosen = null;
  const m = modal({ title: 'شخص جدید در قرضه‌ها', body: `<div class="stack">${debtPickerHTML('npP', kind)}
    <label class="swRow"><span><b>تخفیف ثابت</b><small>هنگام فروش به قرض خودبه‌خود حساب شود</small></span><input type="checkbox" id="npAuto"></label>
    <label class="field"><span>فیصدی تخفیف ثابت ٪</span><input type="number" id="npPct" min="0" max="100" value="0"></label>
    <label class="field"><span>سقف قرضه (۰ = بدون سقف)</span><input type="number" id="npLim" min="0" value="0"></label></div>`,
    foot: `<button class="btn primary" id="npOk">${icon('check', 14)} ذخیره</button><button class="btn" data-close>انصراف</button>` });
  const pk = bindDebtPicker(m.el, 'npP', (x) => { chosen = x; if (x && x.discount_pct) { $('#npPct', m.el).value = x.discount_pct; $('#npAuto', m.el).checked = !!x.auto_discount; } }, { kind });
  $('#npPct', m.el).addEventListener('input', () => { if (Number($('#npPct', m.el).value) > 0) $('#npAuto', m.el).checked = true; });
  $('#npOk', m.el).onclick = () => busy($('#npOk', m.el), async () => {
    if (!chosen) throw new Error('شخص را انتخاب کنید');
    await API.post('/api/debts/person', { ...chosen.debtor, kind: chosen.debtor.kind || pk.kind(), discount_pct: $('#npPct', m.el).value, auto_discount: $('#npAuto', m.el).checked, credit_limit: $('#npLim', m.el).value });
    toast('ذخیره شد', 'good'); m.close(); after && after();
  });
}

// ---------------------------------------------------------------- printed statement (صورت حساب)
function debtStatementHTML(r) {
  const p = r.person;
  // a discount on a sale already lowered the sale's price (net); only the part given on manual debts is subtracted again
  const lines = [...r.sales.map(x => ({ date: x.date, at: x.created_at, text: `فروش ${x.sale_code}${x.items ? ' — ' + x.items : ''}${x.discount ? ` (تخفیف ${money(x.discount)})` : ''}`, debit: r2(x.net - x.returned), credit: 0 })),
    ...r.moves.filter(x => !x.undone_at).map(x => ({ date: x.date, at: x.created_at, text: DEBT_MOVE[x.type][0] + (x.type === 'salary' ? ' — معاش ' + (x.salary_month || '') : '') + (x.type === 'discount' ? ' ' + money(x.amount) : '') + (x.note ? ' — ' + x.note : ''),
      debit: x.type === 'manual' ? x.amount : 0, credit: x.type === 'manual' ? 0 : x.type === 'discount' ? (x.to_manual || 0) : x.amount }))]
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.at).localeCompare(String(b.at)));
  let run = 0;
  const rows = lines.map(l => { run = r2(run + l.debit - l.credit); return `<tr><td>${esc(fmtDateNum(l.date))}</td><td>${esc(l.text)}</td><td>${l.debit ? money(l.debit) : ''}</td><td>${l.credit ? money(l.credit) : ''}</td><td><b>${money(run)}</b></td></tr>`; }).join('');
  const inner = `<table class="rt"><tbody><tr><td>نام: <b>${esc(p.name)}</b>${p.father_name ? ' ولد ' + esc(p.father_name) : ''}</td><td>${DEBT_KIND[p.kind]}${p.patient_code ? ' · ' + esc(p.patient_code) : ''}${p.phone ? ' · <span class="ltr">' + esc(p.phone) + '</span>' : ''}</td></tr></tbody></table>
    <table class="rt" style="margin-top:10px"><thead><tr><th>تاریخ</th><th>شرح</th><th>قرضه</th><th>پرداخت</th><th>باقی</th></tr></thead><tbody>${rows || '<tr><td colspan="5">—</td></tr>'}</tbody></table>
    <p style="font-size:16px;margin-top:14px">قرضه باقی: <b>${money(p.balance)} ${currency()}</b></p>
    <div style="display:flex;justify-content:space-between;margin-top:40px"><span>امضای شخص: ............</span><span>امضای مسئول: ............</span></div>`;
  return reportDocHTML('صورت حساب قرضه دواخانه', inner);
}

// ---------------------------------------------------------------- pharmacy POS: «فروش به قرض»
function posCredit(view, st, recalc) {
  const box = $('#ptNameBox', view); if (!box) return null;
  box.insertAdjacentHTML('afterend', `<div class="crBox"><label class="swRow"><span><b>${icon('wallet', 14)} فروش به قرض</b><small>به حساب قرضه پرسونل یا مریض؛ به صندوق نمی‌رود</small></span><input type="checkbox" id="crOn"></label>
    <div id="crIn" class="hidden">${debtPickerHTML('crP', 'patient')}<label class="swRow hidden" id="crDiscRow"><span><b id="crDiscT"></b><small>تخفیف ثابت این شخص</small></span><input type="checkbox" id="crDisc" checked></label></div></div>`);
  let person = null, baseDisc = null;
  const on = () => $('#crOn', view).checked;
  const applyDisc = () => {
    const row = $('#crDiscRow', view);
    const has = on() && person && person.auto_discount && person.discount_pct > 0;
    row.classList.toggle('hidden', !has);
    if (has) $('#crDiscT', view).textContent = `تخفیف ${fmtNum(person.discount_pct)}٪`;
    if (baseDisc === null) baseDisc = $('#dPct', view).value;
    if (has && $('#crDisc', view).checked) { $('#dPct', view).value = person.discount_pct; $('#dAmt', view).value = ''; }
    else $('#dPct', view).value = baseDisc ?? 0;
    recalc();
  };
  const pk = bindDebtPicker(view, 'crP', (p) => { person = p; applyDisc(); }, { kind: 'patient' });
  $('#crOn', view).onchange = () => {
    $('#crIn', view).classList.toggle('hidden', !on());
    $$('#paid, #pm', view).forEach(x => x.closest('label') && (x.closest('label').style.display = on() ? 'none' : ''));
    $$('.infoBox', $('#paid', view)?.closest('.formGrid') || view).forEach(x => { x.style.display = on() ? 'none' : ''; });   // "pay at the reception" does not apply
    if (!on()) { applyDisc(); baseDisc = null; } else { baseDisc = $('#dPct', view).value; applyDisc(); setTimeout(() => $('#crP [data-dq]', view)?.focus(), 30); }
  };
  $('#crDisc', view).onchange = applyDisc;
  $('#dPct', view).addEventListener('input', () => { if (!on() || !person?.auto_discount) baseDisc = $('#dPct', view).value; });
  return {
    on,
    onCalc(net) {
      $('#change', view).innerHTML = person ? `<span>به حساب قرضه «<b>${esc(person.name)}</b>»: <b class="neg">${money(net)}</b>${person.balance > 0.001 ? ` — قرضه بعد از این: <b>${money(r2(person.balance + net))}</b>` : ''}</span>` : '<span class="neg">شخص قرضه را انتخاب کنید</span>';
    },
    onRx(rx) { baseDisc = String(rx.discount_pct || 0); if (rx.patient && !person) pk.set({ name: rx.patient.full_name, sub: rx.patient.code, balance: 0, debtor: { kind: 'patient', patient_id: rx.patient.id }, kind: 'patient' }); },
    payload() {
      if (!person) throw new Error('برای فروش به قرض، شخص (پرسونل یا مریض) را انتخاب کنید');
      const useFixed = person.auto_discount && person.discount_pct > 0 && $('#crDisc', view).checked;
      return { credit: true, debtor: person.debtor, debtor_discount: useFixed ? undefined : false, paid: 0 };
    }
  };
}

// ---------------------------------------------------------------- cashier: an open pharmacy bill can be moved to «قرضه‌ها»
(() => {
  if (typeof billCardHTML !== 'function') return;
  const orig = billCardHTML;
  billCardHTML = function (b, o = {}) {
    let h = orig(b, o);
    if (b.kind === 'sale' && o.btn !== false && b.due > 0.001) h = h.replace('<button class="btn', `<button class="btn" data-credit="${b.id}" title="به حساب قرضه">${icon('wallet', 15)} قرضه</button><button class="btn`);
    return h;
  };
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-credit]'); if (!c) return;
    e.stopPropagation(); e.preventDefault();
    debtAttachDlg(Number(c.dataset.credit)).catch(errToast);
  }, true);
})();
async function debtAttachDlg(saleId) {
  const s = await API.get('/api/sales/' + saleId);
  let chosen = null;
  const m = modal({ title: `انتقال بل ${esc(s.sale_code)} به قرضه‌ها`, body: `<div class="dbBal"><span>مبلغ</span><b>${money(s.balance)} ${currency()}</b></div>
    <p class="muted small">این بل از صندوق برداشته می‌شود و به حساب قرضه شخص اضافه می‌شود.</p>${debtPickerHTML('atP', 'patient')}`,
    foot: `<button class="btn primary" id="atOk">${icon('check', 14)} انتقال به قرضه</button><button class="btn" data-close>انصراف</button>` });
  const pk = bindDebtPicker(m.el, 'atP', (x) => { chosen = x; });
  if (s.patient) pk.set({ name: s.patient.full_name, sub: s.patient.code, balance: 0, debtor: { kind: 'patient', patient_id: s.patient.id }, kind: 'patient' });
  else if (s.patient_name) $('#atP [data-dq]', m.el).value = s.patient_name;
  $('#atOk', m.el).onclick = () => busy($('#atOk', m.el), async () => {
    if (!chosen) throw new Error('شخص را انتخاب کنید');
    const r = await API.post('/api/debts/attach-sale', { sale_id: saleId, debtor: chosen.debtor });
    toast(`به حساب قرضه «${r.name}» رفت`, 'good'); m.close(); reloadPage();
  });
}
