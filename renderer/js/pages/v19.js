/* v1.9: approved computers. A station computer (or a browser) is approved once by the admin with a 6-digit
   code; then the server decides its station. Also: recovery code for encrypted backups. Loaded after v18.js. */
'use strict';

const V19_ST = { stock: 'انبار و حسابات', reception: 'پذیرش و نوبت', doctor: 'داکتر', pharmacy: 'دواخانه', lab: 'لابراتوار' };

// ---------------------------------------------------------------- pairing screen (shown instead of the login)
async function showPairing(dv) {
  const card = $('#loginForm'); if (!card) return;
  const app = window.native && window.native.station;
  let info = {}; try { info = (window.native && window.native.info) ? await window.native.info() : {}; } catch (_) { }
  const fixed = app && V19_ST[app] ? app : '';
  const fp = info.server_fp || dv.server_fp || '';
  const top = card.querySelector('.loginTop')?.outerHTML || '';
  card.onsubmit = (e) => e.preventDefault();
  if (app === 'admin') {   // the Admin program only runs on the server PC
    card.innerHTML = `${top}<div class="warnBox">برنامه مدیر فقط روی کمپیوتر سرور (همان کمپیوتری که دیتابیس دارد) کار می‌کند. در کمپیوترهای دیگر برنامه همان بخش (پذیرش، داکتر، دواخانه، لابراتوار، انبار) را نصب کنید.</div>`;
    return;
  }
  card.innerHTML = `${top}
    <h2 class="pairH">${icon('shield', 18)} تأیید این کمپیوتر</h2>
    <p>برای امنیت، هر کمپیوتر فقط یک بار توسط مدیر تأیید می‌شود. بعد از تأیید، این کمپیوتر همیشه فقط برای بخش خودش باز می‌شود.</p>
    <div id="pairForm">
      ${fixed ? `<div class="pairSt">بخش: <b>${esc(V19_ST[fixed])}</b></div>` : `<label class="field"><span>این کمپیوتر / مرورگر برای کدام بخش است؟</span><select id="pSt">${Object.entries(V19_ST).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>`}
      <label class="field"><span>نام این کمپیوتر</span><input id="pName" maxlength="60" value="${esc(info.hostname || '')}" placeholder="مثلاً: کمپیوتر لابراتوار ۱"></label>
      <button class="btn primary" type="button" id="pGo">درخواست تأیید از مدیر</button>
    </div>
    <div id="pairWait" class="hidden"></div>
    <div class="loginErr" id="pErr"></div>
    ${fp ? `<div class="loginHint">شناسه سرور: <b class="ltr">${esc(fp)}</b> — باید با شناسه‌ای که در برنامه مدیر (سیستم و امنیت ← کمپیوترهای مجاز) نوشته شده یکی باشد.</div>` : ''}`;
  let timer = null;
  const wait = (r) => {
    $('#pairForm').classList.add('hidden'); const w = $('#pairWait'); w.classList.remove('hidden');
    w.innerHTML = `<div class="pairCode ltr">${esc(r.code.slice(0, 3))} ${esc(r.code.slice(3))}</div>
      <p class="pairHow">این کد را به مدیر بدهید. در برنامه مدیر: <b>سیستم و امنیت ← کمپیوترهای مجاز</b>، کد را بنویسد و «تأیید» بزند.</p>
      <div class="pairSpin">${icon('clock', 14)} منتظر تأیید مدیر… <span id="pLeft"></span></div>
      <button class="btn sm" type="button" id="pAgain">کد جدید</button>`;
    const until = Date.now() + r.expires_in * 1000;
    $('#pAgain').onclick = () => { clearInterval(timer); $('#pairWait').classList.add('hidden'); $('#pairForm').classList.remove('hidden'); };
    timer = setInterval(async () => {
      const left = Math.max(0, Math.round((until - Date.now()) / 60000)); const pl = $('#pLeft'); if (pl) pl.textContent = `(${left} دقیقه)`;
      try {
        const s = await API.post('/api/pair/status', { id: r.id, poll: r.poll });
        if (s.status === 'approved') { clearInterval(timer); $('#pairWait').innerHTML = `<div class="pairOk">${icon('check', 18)} تأیید شد — ${esc(V19_ST[s.station] || s.station)}</div>`; setTimeout(() => location.reload(), 900); }
        else if (s.status === 'rejected' || s.status === 'expired') { clearInterval(timer); $('#pErr').textContent = s.status === 'rejected' ? 'مدیر این درخواست را رد کرد.' : 'وقت کد تمام شد؛ دوباره درخواست کنید.'; $('#pAgain').click(); }
      } catch (e) { $('#pErr').textContent = e.message; }
    }, 2000);
  };
  $('#pGo').onclick = async () => {
    $('#pErr').textContent = '';
    try { wait(await API.post('/api/pair/start', { station: fixed || $('#pSt').value, name: $('#pName').value, kind: app ? 'app' : 'browser' })); }
    catch (e) { $('#pErr').textContent = e.message; }
  };
}

// ---------------------------------------------------------------- admin: approved computers
Pages.devices = {
  async render(view) {
    view.innerHTML = `<div class="pageHead"><div><h1>کمپیوترهای مجاز</h1><p>فقط کمپیوترهایی که اینجا تأیید شده‌اند به سیستم وصل می‌شوند، و هر کدام فقط برای بخش خودش.</p></div>
      <div class="toolbar"><button class="btn" data-act="reload">${icon('refresh')} تازه</button></div></div>
      <div class="grid g-21"><div class="card"><h2>${icon('plus', 16)} تأیید کمپیوتر جدید</h2>
        <p class="muted small" style="line-height:1.9;margin-top:0">برنامه بخش را روی آن کمپیوتر باز کنید و «درخواست تأیید» بزنید. کد ۶ رقمی که آنجا نشان داده می‌شود را اینجا بنویسید.</p>
        <div class="filterBar devApprove"><label class="field"><span>کد ۶ رقمی</span><input id="dvCode" class="ltr" inputmode="numeric" maxlength="7" placeholder="000 000" autocomplete="off"></label>
        <label class="field"><span>نام (اختیاری)</span><input id="dvName" maxlength="60" placeholder="مثلاً لابراتوار ۱"></label>
        <button class="btn primary" data-act="approve">${icon('check')} تأیید</button></div>
        <div id="dvPend"></div></div>
        <div class="card"><h2>${icon('shield', 16)} شناسه این سرور</h2><div class="devFp ltr" id="dvFp">—</div>
        <p class="muted small" style="line-height:1.9">هنگام تأیید، همین شناسه روی صفحه کمپیوتر بخش هم نوشته شده است. اگر فرق داشت تأیید نکنید — ممکن است کمپیوتر دیگری خود را سرور نشان داده باشد.</p></div></div>
      <div class="card"><div class="tableWrap"><table class="t"><thead><tr><th></th><th>نام</th><th>بخش</th><th>نوع</th><th>IP</th><th>آخرین فعالیت</th><th>تأیید شده</th><th></th></tr></thead><tbody id="dvB"></tbody></table></div></div>`;
    let data = null;
    const kind = (k) => k === 'app' ? 'برنامه' : 'مرورگر';
    const load = async () => {
      data = await API.get('/api/devices');
      $('#dvFp', view).textContent = data.server_fp || '—';
      $('#dvPend', view).innerHTML = data.pending.length ? `<div class="devPend"><b>${data.pending.length} درخواست منتظر</b>${data.pending.map(p => `<div class="devPendRow"><span>${esc(V19_ST[p.station] || p.station)} — ${esc(p.name || '')}</span><span class="ltr muted">${esc(p.ip || '')}</span><span class="muted small">${fmtTime(p.created_at)}</span><button class="btn sm ghost" data-act="reject" data-id="${p.id}">${icon('x', 12)} رد</button></div>`).join('')}<small class="muted">کدها اینجا نشان داده نمی‌شوند؛ کد را از صفحه همان کمپیوتر بخوانید.</small></div>` : '';
      const live = data.devices.filter(d => !d.revoked_at), gone = data.devices.filter(d => d.revoked_at);
      $('#dvB', view).innerHTML = live.map(d => `<tr><td><span class="v17Dot ${d.online ? 'on' : ''}"></span></td><td><b>${esc(d.name)}</b></td><td>${esc(V19_ST[d.station] || d.station)}</td><td>${kind(d.kind)}</td><td class="ltr">${esc(d.last_ip || d.ip || '')}</td>
          <td>${d.last_seen ? fmtDateTime(d.last_seen) : '—'}</td><td class="small">${fmtDate(d.approved_at)}${d.approved_by_name ? ' · ' + esc(d.approved_by_name) : ''}</td>
          <td class="nowrap"><button class="btn sm" data-act="edit" data-id="${d.id}">${icon('edit', 13)} تغییر</button> <button class="btn sm dangerText" data-act="revoke" data-id="${d.id}">${icon('x', 13)} حذف دسترسی</button></td></tr>`).join('')
        + (gone.length ? `<tr><td colspan="8" class="muted small">${gone.length} کمپیوتر حذف شده: ${gone.map(d => esc(d.name)).join('، ')}</td></tr>` : '')
        || '<tr><td colspan="8" class="empty">هنوز کمپیوتری تأیید نشده</td></tr>';
    };
    const find = (b) => data.devices.find(d => d.id === Number(b.dataset.id));
    actions(view, {
      reload: load,
      approve: async (b) => busy(b, async () => {
        const r = await API.post('/api/devices/approve', { code: $('#dvCode', view).value, name: $('#dvName', view).value });
        toast(`«${r.name}» برای ${V19_ST[r.station] || r.station} تأیید شد`, 'good'); $('#dvCode', view).value = ''; $('#dvName', view).value = ''; load();
      }),
      reject: async (b) => { await API.post('/api/devices/reject/' + b.dataset.id); load(); },
      edit: async (b) => {
        const d = find(b);
        const m = modal({ title: 'تغییر کمپیوتر', body: `<div class="stack"><label class="field"><span>نام</span><input id="deN" value="${esc(d.name)}" maxlength="60"></label>
          <label class="field"><span>بخش</span><select id="deS">${opt(Object.entries(V19_ST), d.station)}</select></label><div class="muted small">اگر بخش عوض شود، کاربرانی که در این کمپیوتر وارد شده‌اند خارج می‌شوند.</div></div>`,
          foot: `<button class="btn primary" id="deOk">ذخیره</button><button class="btn" data-close>انصراف</button>` });
        $('#deOk', m.el).onclick = () => busy($('#deOk', m.el), async () => { await API.post('/api/devices/update/' + d.id, { name: $('#deN', m.el).value, station: $('#deS', m.el).value }); m.close(); toast('ذخیره شد', 'good'); load(); });
      },
      revoke: async (b) => {
        const d = find(b);
        if (!await confirmDlg(`دسترسی «${esc(d.name)}» (${esc(V19_ST[d.station] || d.station)}) حذف شود؟ این کمپیوتر فوراً قطع می‌شود و برای وصل شدن دوباره باید از نو تأیید شود.`, { danger: true, okText: 'حذف دسترسی' })) return;
        await API.post('/api/devices/revoke/' + d.id); toast('دسترسی حذف شد', 'good'); load();
      }
    });
    $('#dvCode', view).addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-act="approve"]', view).click(); });
    await load();
  },
  onEvent(m) { if (m.type === 'pair:request' || m.type === 'presence') reloadPage(); }
};

// menu: in the "system & security" page as the second tab; and as a page when the old menu is used
(() => {
  NAV.splice(NAV.findIndex(n => n[0] === 'sessions') + 1, 0, ['devices', 'کمپیوترهای مجاز', 'shield', ['admin'], 'admin']);
  NAV_SHORT.devices = 'کمپیوترهای مجاز';
  const sys = HUBS.find(h => h[0] === 'a-system');
  if (sys) { sys[5].splice(1, 0, ['devices', 'کمپیوترهای مجاز']); HUB_OF.devices = 'a-system'; NavCfg.items = ((orig) => function (role, w) { const l = orig(role, w); return hubsOn() && role === 'admin' ? l.filter(n => n[0] !== 'devices') : l; })(NavCfg.items); }
  // "admin may open station programs" no longer exists: the admin account works only on the server PC
  const g = FEATURES[0][2]; const i = g.findIndex(x => x[0] === 'station_lock_admin'); if (i >= 0) g.splice(i, 1);
  const P = Pages.settings; if (P) { const o = P.render; P.render = async function (v, p) { await o.call(this, v, p); $('[name="station_lock_admin"]', v)?.closest('label')?.remove(); }; }
})();

// ---------------------------------------------------------------- backups: encrypted, with a recovery code
(() => {
  const P = Pages.backup; if (!P) return; const orig = P.render;
  P.render = async function (view, params) {
    await orig.call(this, view, params);
    view.insertAdjacentHTML('beforeend', `<div class="card"><h2>${icon('shield', 16)} پشتیبان‌ها رمزگذاری شده‌اند</h2>
      <p class="muted" style="line-height:1.9;margin-top:0">همه پشتیبان‌ها (روی این کمپیوتر، فلش و فایل دانلود شده) رمزگذاری می‌شوند؛ بدون کلید این کمپیوتر خوانده نمی‌شوند.
      اگر این کمپیوتر خراب شود، برای بازگردانی پشتیبان در کمپیوتر جدید <b>کد بازیابی</b> لازم است. آن را یک بار ببینید، روی کاغذ بنویسید و جای امن نگه دارید.</p>
      <button class="btn" data-act="recovery">${icon('eye')} نمایش کد بازیابی</button></div>`);
    actions(view, {
      recovery: async () => {
        const pw = await promptDlg('نمایش کد بازیابی', { label: 'برای امنیت، رمز عبور خود را دوباره بنویسید', type: 'password', okText: 'نمایش' }); if (!pw) return;
        try {
          const code = await API.post('/api/backups/recovery-code', { password: pw });
          modal({ title: 'کد بازیابی پشتیبان', body: `<div class="recCode ltr">${esc(code)}</div><p class="muted small" style="line-height:1.9">این کد را روی کاغذ بنویسید و جای امن (نه روی همین کمپیوتر) نگه دارید. هر کسی این کد و فایل پشتیبان را داشته باشد، همه اطلاعات را می‌بیند.</p>` });
        } catch (e) { errToast(e); }
      }
    });
  };
  // restoring a backup from another computer asks for its recovery code
  const origPost = API.post.bind(API);
  API.post = async function (url, body) {
    try { return await origPost(url, body); }
    catch (e) {
      if (url !== '/api/backups/restore' || e.code !== 'need_recovery') throw e;
      const code = await promptDlg('کد بازیابی', { label: 'این پشتیبان در کمپیوتر دیگری رمزگذاری شده. کد بازیابی آن کمپیوتر را بنویسید:', okText: 'بازگردانی' });
      if (!code) throw e;
      return origPost(url, { ...body, recovery: code });
    }
  };
})();
