/* v1.7: duplicate patients and merging two files into one, active sessions (sign a computer out),
   system health (database, backups, passwords, disk). Loaded after app.js. */
'use strict';

// ---------------------------------------------------------------- menu entries
(() => {
  const after = (page, entry) => { const i = NAV.findIndex(n => n[0] === page); NAV.splice(i < 0 ? NAV.length - 1 : i + 1, 0, entry); };
  after('patients', ['pt-dupes', 'مریضان تکراری و یکجا کردن', 'users', ['reception'], 'reception']);
  after('audit', ['sessions', 'ورودهای فعال و امنیت', 'shield', ['admin'], 'admin']);
  after('sessions', ['health', 'وضعیت سیستم', 'database', ['admin'], 'admin']);
  Object.assign(NAV_SHORT, { 'pt-dupes': 'مریضان تکراری', sessions: 'ورودهای فعال', health: 'وضعیت سیستم' });
})();

const V17_REASON = { name: 'نام و ولد یکسان', phone: 'تلفن و نام یکسان', tazkira: 'نمبر تذکره یکسان' };
const V17_TABLES = { visits: 'پذیرش‌ها', encounters: 'ویزیت‌ها', prescriptions: 'نسخه‌ها', lab_requests: 'آزمایش‌ها', sales: 'فروش دواخانه', admissions: 'بستر',
  deposits: 'پول امانت', patient_docs: 'اسناد', vaccinations: 'واکسین‌ها', certificates: 'تصدیق‌ها', reminders_log: 'یادآوری‌ها', lab_referrals: 'ارجاع به لابراتوار' };
const v17Table = (t) => V17_TABLES[t] || t;
const V17_FIELDS = { father_name: 'ولد', birth_date: 'تاریخ تولد', phone: 'تلفن', address: 'آدرس', tazkira: 'تذکره', blood_group: 'گروپ خون', emergency_name: 'شخص اضطراری', emergency_phone: 'تلفن اضطراری', insurance: 'بیمه', insurance_no: 'نمبر بیمه' };

// ---------------------------------------------------------------- duplicate patients
Pages['pt-dupes'] = {
  async render(view) {
    view.innerHTML = `<div class="pageHead"><div><h1>مریضان تکراری و یکجا کردن</h1><p>مریضی که دو بار ثبت شده، دو کد و دو پرونده دارد. اینجا پرونده‌ها یکجا می‌شوند: همه پذیرش‌ها، نسخه‌ها، آزمایش‌ها، فروشات و اسناد به یک کد منتقل می‌شوند و کد دیگر حذف می‌شود.</p></div>
      <div class="toolbar"><button class="btn" data-act="reload">${icon('refresh')} جستجوی دوباره</button></div></div>
      <div class="card"><h2>${icon('user', 16)} یکجا کردن با کد</h2>
        <div class="filterBar v17Codes"><label class="field"><span>کد تکراری که حذف می‌شود</span><input id="dkDrop" class="ltr" placeholder="P-10007"></label>
        <span class="v17Arrow">←</span>
        <label class="field"><span>کد مریض که می‌ماند</span><input id="dkKeep" class="ltr" placeholder="P-10001"></label>
        <button class="btn primary" data-act="bycode">${icon('search')} بررسی و یکجا کردن</button></div></div>
      <div id="dkSum" class="muted small" style="margin:14px 2px 8px"></div>
      <div id="dkList"></div>`;
    let groups = [];
    const keepOf = (g) => [...g.patients].sort((a, b) => b.visits - a.visits || a.id - b.id)[0].id;
    const draw = () => {
      $('#dkSum', view).textContent = groups.length ? `${groups.length} گروه مریض احتمالاً تکراری پیدا شد. مریضی که «می‌ماند» را انتخاب کنید (پیش‌فرض: بیشترین پذیرش).` : '';
      $('#dkList', view).innerHTML = groups.map((g, gi) => {
        const k = keepOf(g);
        return `<div class="card v17Grp" data-g="${gi}"><div class="v17GrpHead"><span class="pill">${esc(V17_REASON[g.reason] || g.reason)}</span><span class="muted small">${g.patients.length} پرونده</span>
          <span class="grow"></span><button class="btn sm" data-act="ignore" data-g="${gi}">${icon('x', 13)} اشخاص مختلف‌اند</button><button class="btn sm primary" data-act="merge" data-g="${gi}">${icon('users', 13)} یکجا کردن</button></div>
          <div class="tableWrap"><table class="t"><thead><tr><th>می‌ماند</th><th>کد</th><th>نام</th><th>ولد</th><th>جنس</th><th>سن</th><th>تلفن</th><th>تذکره</th><th>پذیرش</th><th>آخرین مراجعه</th><th>ثبت</th></tr></thead><tbody>
          ${g.patients.map(p => `<tr><td><input type="radio" name="keep${gi}" value="${p.id}" ${p.id === k ? 'checked' : ''}></td><td class="codeTag">${esc(p.code)}</td><td><b>${esc(p.full_name)}</b></td><td>${esc(p.father_name || '')}</td><td>${sexFa(p.sex)}</td><td>${esc(ageLabel(p.birth_date))}</td>
            <td class="ltr">${esc(p.phone || '')}</td><td class="ltr">${esc(p.tazkira || '')}</td><td>${p.visits}</td><td>${p.last_visit ? fmtDate(p.last_visit) : '—'}</td><td>${fmtDate(p.created_at)}</td></tr>`).join('')}
          </tbody></table></div></div>`;
      }).join('') || `<div class="card empty">${icon('check', 18)} مریض تکراری پیدا نشد</div>`;
    };
    const load = async () => { $('#dkList', view).innerHTML = '<div class="card empty">در حال جستجو…</div>'; groups = await API.get('/api/patients/duplicates'); draw(); };
    actions(view, {
      reload: load,
      ignore: async (b) => {
        const g = groups[b.dataset.g]; if (!await confirmDlg('این پرونده‌ها مربوط به اشخاص مختلف است؟ این گروه دیگر نشان داده نمی‌شود.')) return;
        await API.post('/api/patients/duplicates/ignore', { ids: g.patients.map(p => p.id) }); groups.splice(Number(b.dataset.g), 1); draw(); toast('ثبت شد', 'good');
      },
      merge: async (b) => {
        const gi = Number(b.dataset.g), g = groups[gi];
        const keep = Number(($(`input[name="keep${gi}"]:checked`, view) || {}).value);
        const drops = g.patients.filter(p => p.id !== keep);
        for (const d of drops) { const ok = await v17MergeDialog({ keep, drop: d.id }); if (!ok) return load(); }
        await load();
      },
      bycode: async () => {
        const kc = $('#dkKeep', view).value.trim(), dc = $('#dkDrop', view).value.trim();
        if (!kc || !dc) return toast('هر دو کد را بنویسید', 'bad');
        if (await v17MergeDialog({ keep_code: kc, drop_code: dc })) { $('#dkKeep', view).value = ''; $('#dkDrop', view).value = ''; load(); }
      }
    });
    await load();
  }
};

// preview what will move, then merge — resolves true when merged
async function v17MergeDialog(q) {
  const pv = await API.get('/api/patients/merge-preview', q);
  const K = pv.keep, D = pv.drop;
  const box = (p, cls, t) => `<div class="v17Pt ${cls}"><small>${t}</small><b>${esc(p.full_name)}</b><span>${esc(p.father_name ? 'ولد ' + p.father_name : '')}</span><span class="codeTag">${esc(p.code)}</span><span class="muted small">${sexFa(p.sex)} · ${esc(ageLabel(p.birth_date))} · <span class="ltr">${esc(p.phone || '')}</span></span></div>`;
  const moves = Object.entries(pv.move);
  const fill = Object.entries(pv.fill);
  return new Promise(resolve => {
    const m = modal({ title: 'یکجا کردن دو پرونده', size: 'wide', onClose: () => resolve(false), body: `
      <div class="v17Pair">${box(D, 'drop', 'حذف می‌شود')}<span class="v17Arrow">←</span>${box(K, 'keep', 'می‌ماند')}</div>
      ${pv.sex_differs ? `<div class="v17Warn">${icon('alert', 16)} جنس این دو پرونده فرق دارد. مطمئن شوید یک نفر است.</div>` : ''}
      <h3 class="v17H">به ${esc(K.code)} منتقل می‌شود</h3>
      ${moves.length ? `<div class="v17Chips">${moves.map(([t, c]) => `<span>${esc(v17Table(t))} <b>${c}</b></span>`).join('')}</div>` : '<div class="muted small">پرونده تکراری هیچ سابقه‌ای ندارد.</div>'}
      ${fill.length ? `<h3 class="v17H">معلومات خالی ${esc(K.code)} پر می‌شود</h3><div class="v17Chips">${fill.map(([k, v]) => `<span>${esc(V17_FIELDS[k] || k)}: <b>${esc(v)}</b></span>`).join('')}</div>` : ''}
      <p class="muted small" style="margin-top:14px;line-height:1.9">حساسیت‌ها، امراض مزمن و یادداشت‌های هر دو پرونده نگه داشته می‌شود. این کار برگشت ندارد؛ قبل از آن یک پشتیبان خودکار گرفته می‌شود اگر روشن باشد.</p>`,
      foot: `<button class="btn danger" data-ok>${icon('users', 14)} یکجا کن</button><button class="btn" data-no>انصراف</button>` });
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-ok]', m.el).onclick = (e) => busy(e.currentTarget, async () => {
      try { const r = await API.post('/api/patients/merge', { keep: K.id, drop: D.id }); toast(`${D.code} با ${r.code} یکجا شد`, 'good'); resolve(true); m.el.remove(); }
      catch (err) { errToast(err); }
    });
  });
}

// "duplicates" button on the patients page
(() => {
  const P = Pages.patients; if (!P) return; const orig = P.render;
  P.render = async function (view, params) {
    await orig.call(this, view, params);
    const tb = $('.pageHead .toolbar', view); if (!tb || !isRole('reception') || !canSee('pt-dupes')) return;
    tb.insertAdjacentHTML('beforeend', `<button class="btn" type="button" id="ptDupBtn">${icon('users')} تکراری‌ها</button>`);
    $('#ptDupBtn', view).onclick = () => go('pt-dupes');
  };
})();

// ---------------------------------------------------------------- active sessions
Pages.sessions = {
  async render(view) {
    const days = App.settings.session_idle_days ?? '30';
    view.innerHTML = `<div class="pageHead"><div><h1>ورودهای فعال و امنیت</h1><p>هر کمپیوتر یا مرورگری که با یک کاربر وارد شده اینجا دیده می‌شود. اگر کمپیوتری گم یا فروخته شد، یا کارمندی رفت، ورودش را همین‌جا ببندید.</p></div>
      <div class="toolbar"><button class="btn" data-act="reload">${icon('refresh')} تازه</button><button class="btn danger" data-act="others">${icon('x')} بستن همه ورودها به جز خودم</button></div></div>
      <div class="grid g4" id="ssK"></div>
      <div class="card"><div class="tableWrap"><table class="t"><thead><tr><th></th><th>کاربر</th><th>نقش</th><th>ایستگاه</th><th>IP</th><th>ورود</th><th>آخرین فعالیت</th><th></th></tr></thead><tbody id="ssB"></tbody></table></div></div>
      <div class="card"><h2>${icon('shield', 16)} قواعد امنیتی</h2>
        <label class="swRow"><span><b>ورودی که چند روز استفاده نشده باطل شود</b><small>بعد از این مدت بی‌استفاده، آن کمپیوتر دوباره رمز می‌خواهد. صفر = هیچ وقت.</small></span><input type="number" min="0" max="365" class="numIn" id="ssDays" value="${esc(days)}"></label>
        <div class="swRow"><span><b>قفل بعد از رمز نادرست</b><small>بعد از ۵ رمز نادرست برای یک نام کاربری، همان کمپیوتر ۵ دقیقه صبر می‌کند؛ بعد از ۲۰ رمز نادرست از یک کمپیوتر، ۱۵ دقیقه. ورودهای ناموفق در «گزارش فعالیت‌ها» با نام login_failed ثبت می‌شود.</small></span><span class="pill good">همیشه روشن</span></div>
      </div>`;
    const roleFa = (r) => (STATIONS[r] && STATIONS[r].short) || r;
    const load = async () => {
      const rows = await API.get('/api/sessions');
      const on = rows.filter(r => r.online).length, users = new Set(rows.map(r => r.user_id)).size;
      $('#ssK', view).innerHTML = kpi('ورودهای باز', rows.length, { ic: 'user' }) + kpi('همین حالا وصل', on, { ic: 'network', cls: 'good' }) + kpi('کاربران', users, { ic: 'users', cls: 'info' })
        + kpi('بی‌استفاده بیش از ۷ روز', rows.filter(r => r.last_seen && (Date.now() - toDate(r.last_seen)) > 7 * 864e5).length, { ic: 'clock', cls: 'warn' });
      $('#ssB', view).innerHTML = rows.map(r => `<tr><td><span class="v17Dot ${r.online ? 'on' : ''}" title="${r.online ? 'وصل' : 'آفلاین'}"></span></td>
        <td><b>${esc(r.full_name || r.username)}</b> <span class="muted small ltr">${esc(r.username)}</span>${r.mine ? ' <span class="pill info">شما</span>' : ''}</td><td>${esc(roleFa(r.role))}</td><td>${esc(roleFa(r.station))}</td>
        <td class="ltr">${esc(r.ip || '')}</td><td>${fmtDateTime(r.created_at)}</td><td>${r.last_seen ? fmtDateTime(r.last_seen) : '—'}</td>
        <td class="nowrap">${r.mine ? '' : `<button class="btn sm" data-act="end" data-id="${esc(r.id)}">${icon('x', 13)} بستن</button> <button class="btn sm ghost" data-act="user" data-u="${r.user_id}" data-n="${esc(r.full_name || r.username)}">همه ورودهای این کاربر</button>`}</td></tr>`).join('')
        || '<tr><td colspan="8" class="empty">ورودی وجود ندارد</td></tr>';
    };
    const end = async (body, msg) => { if (!await confirmDlg(msg, { danger: true, okText: 'بستن' })) return; const n = await API.post('/api/sessions/end', body); toast(`${n} ورود بسته شد`, 'good'); load(); };
    actions(view, {
      reload: load,
      end: (b) => end({ id: b.dataset.id }, 'این ورود بسته شود؟ آن کمپیوتر دوباره رمز می‌خواهد.'),
      user: (b) => end({ user_id: Number(b.dataset.u) }, `همه ورودهای «${esc(b.dataset.n)}» بسته شود؟`),
      others: () => end({ all_others: 1 }, 'همه کمپیوترها به جز این کمپیوتر خارج شوند؟ همه باید دوباره رمز بزنند.')
    });
    $('#ssDays', view).addEventListener('change', async (e) => {
      const v = String(Math.max(0, Math.min(365, Number(e.target.value) || 0)));
      try { await API.post('/api/settings', { session_idle_days: v }); App.settings.session_idle_days = v; e.target.value = v; toast('ذخیره شد', 'good'); } catch (err) { errToast(err); }
    });
    await load();
  }
};

// ---------------------------------------------------------------- system health
Pages.health = {
  async render(view) {
    view.innerHTML = `<div class="pageHead"><div><h1>وضعیت سیستم</h1><p>سلامت دیتابیس، پشتیبان‌ها، رمزها و هارد دیسک کمپیوتر سرور در یک نگاه.</p></div>
      <div class="toolbar"><button class="btn" data-act="reload">${icon('refresh')} بررسی دوباره</button><button class="btn" data-act="backup">${icon('database')} پشتیبان‌ها</button></div></div>
      <div id="hlBody"><div class="card empty">در حال بررسی…</div></div>`;
    const lv = { good: ['good', 'check', 'خوب'], warn: ['warn', 'alert', 'توجه'], bad: ['bad', 'alert', 'مشکل'] };
    const mb = (b) => b == null ? '—' : b > 1024 ** 3 ? (b / 1024 ** 3).toFixed(1) + ' GB' : (b / 1048576).toFixed(1) + ' MB';
    const up = (s) => { const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d} روز ${h} ساعت` : h ? `${h} ساعت ${m} دقیقه` : `${m} دقیقه`; };
    const load = async () => {
      const h = await API.get('/api/system/health');
      const order = { bad: 0, warn: 1, good: 2 };
      const head = { good: 'همه چیز درست است', warn: 'چند مورد توجه می‌خواهد', bad: 'مشکل جدی وجود دارد' }[h.level];
      $('#hlBody', view).innerHTML = `<div class="v17Head ${h.level}">${icon(lv[h.level][1], 26)}<div><b>${head}</b><small>نسخه ${esc(h.version)} · روشن از ${up(h.uptime_s)} · ${h.online} کمپیوتر وصل</small></div></div>
        <div class="grid g4">${kpi('حجم دیتابیس', mb(h.db.size), { ic: 'database' })}${kpi('جای خالی دیسک', h.disk ? mb(h.disk.free) : '—', { ic: 'box', cls: h.disk && h.disk.free < 1024 ** 3 ? 'bad' : '' })}${kpi('ورودهای باز', h.sessions, { ic: 'user' })}${kpi('حافظه برنامه', h.memory_mb + ' MB', { ic: 'settings' })}</div>
        <div class="grid g-21"><div class="card"><h2>${icon('shield', 16)} بررسی‌ها</h2><div class="v17Checks">${h.checks.sort((a, b) => order[a.level] - order[b.level]).map(c => `<div class="v17Chk ${c.level}">${icon(lv[c.level][1], 16)}<div><b>${esc(c.title)}</b>${c.detail ? `<small>${esc(c.detail)}</small>` : ''}</div><span class="pill ${lv[c.level][0]}">${lv[c.level][2]}</span></div>`).join('')}</div></div>
        <div class="card"><h2>${icon('list', 16)} تعداد ثبت‌ها</h2><table class="t"><tbody>${h.tables.map(t => `<tr><td class="ltr">${esc(t.table)}</td><td>${t.rows == null ? '—' : money(t.rows)}</td></tr>`).join('')}</tbody></table>
          <h2 style="margin-top:16px">${icon('database', 16)} آخرین پشتیبان‌ها</h2><table class="t"><tbody>${h.backups.map(b => `<tr><td class="ltr small">${esc(b.name)}</td><td>${fmtDateTime(b.at)}</td><td>${mb(b.size)}</td></tr>`).join('') || '<tr><td class="empty">پشتیبانی نیست</td></tr>'}</tbody></table>
          <p class="muted small ltr" style="margin-top:12px;word-break:break-all">${esc(h.db.file)} · schema ${esc(h.db.schema || '')} · node ${esc(h.node)}${h.electron ? ' · electron ' + esc(h.electron) : ''}</p></div></div>`;
    };
    actions(view, { reload: load, backup: () => go('backup') });
    await load();
  }
};

// a session closed by the admin signs this computer out at once
(() => {
  const orig = onLiveEvent;
  onLiveEvent = function (m) { if (m && m.type === 'session:ended') return onSessionLost(); return orig(m); };
})();
