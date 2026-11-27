/* v1.8: a cleaner admin panel.
   - 30 menu pages become 11: related pages are tabs of one page ("hubs"), duplicates are removed.
   - Settings without printing; one "print design" page for headers, prescription, receipts and the lab report.
   - Simpler dashboard: today's numbers first, one "needs attention" list, one chart.
   Only the admin program changes; the other stations keep their menus. Loaded after app.js. */
'use strict';

// [hub page, menu label, icon, group, description, [[member page, tab label, settings tabs to keep?]]]
const HUBS = [
  ['a-money', 'صندوق و حسابات', 'money', 'work', 'پول همه بخش‌ها: بل‌های باز، حسابات روز و تحویل صندوق، برداشت‌ها و حساب ماهوار.',
    [['cashier', 'صندوق مرکزی'], ['rc-cash', 'حسابات روز'], ['all-wd', 'برداشت‌ها'], ['rc-month', 'ماهوار لابراتوار'], ['ph-month', 'ماهوار دواخانه']]],
  ['a-pharmacy', 'دواخانه', 'pill', 'work', 'فروش، موجودی، کمبودها و فروش روزانه دواخانه.',
    [['adm-pharmacy', 'خلاصه'], ['sales', 'لیست فروشات'], ['ph-daily', 'فروش روزانه']]],
  ['a-staff', 'کارمندان و معاشات', 'users', 'work', 'کارمندان، حاضری و رخصتی، معاشات و برداشت از معاش.',
    [['staff', 'کارمندان'], ['attendance', 'حاضری و رخصتی'], ['payroll', 'معاشات']]],
  ['a-dupes', 'مریضان تکراری', 'users', 'work', 'پرونده‌هایی که یک مریض دو بار ثبت شده را پیدا و یکجا کنید.',
    [['pt-dupes', 'مریضان تکراری']]],
  ['a-people', 'کاربران و داکتران', 'steth', 'setup', 'کاربران برنامه و دسترسی‌ها، داکتران، بخش‌ها، خدمات و فیس.',
    [['users', 'کاربران و دسترسی'], ['setup', 'داکتران، خدمات و فیس']]],
  ['a-settings', 'تنظیمات', 'settings', 'setup', 'کلینیک، کدها، دواخانه، صندوق، رنگ‌ها و لیست‌ها؛ و قابلیت‌ها و منوهای هر ایستگاه.',
    [['settings', 'تنظیمات عمومی', { drop: ['rx', 'lab', 'menus'] }], ['features', 'قابلیت‌ها و منوها']]],
  ['a-print', 'طرح چاپ', 'print', 'setup', 'سربرگ و پاورقی نسخه، راپور و رسیدها، و تنظیمات چاپ نسخه و راپور لابراتوار.',
    [['headers', 'سربرگ‌ها'], ['settings', 'نسخه، رسید و راپور', { keep: ['rx', 'lab'] }]]],
  ['a-system', 'سیستم و امنیت', 'shield', 'setup', 'کمپیوترهای وصل، ورودها، سلامت سیستم، پشتیبان و گزارش فعالیت‌ها.',
    [['health', 'وضعیت سیستم'], ['network', 'شبکه و ایستگاه‌ها'], ['sessions', 'ورودهای فعال'], ['backup', 'پشتیبان'], ['audit', 'گزارش فعالیت‌ها']]]
];
const HUB_OF = {};   // member page → hub (first hub that has it)
for (const h of HUBS) for (const m of h[5]) if (!HUB_OF[m[0]]) HUB_OF[m[0]] = h[0];
const hubsOn = () => App.settings?.admin_hubs !== '0' && viewRole() === 'admin';

// ---------------------------------------------------------------- menu
(() => {
  // admin menu groups, in this order: daily work, setup & system, then the station pages left on
  NAV_GROUPS.work = 'کار روزانه'; NAV_GROUPS.setup = 'تنظیمات و سیستم';
  // the dashboard, lab summary and duplicate patients move into "daily work"; the hubs follow the dashboard
  const take = (page) => { const i = NAV.findIndex(n => n[0] === page); return i < 0 ? null : NAV.splice(i, 1)[0]; };
  // (pt-dupes keeps its place in the reception menu; the admin opens it through the one-tab page "a-dupes")
  const dash = take('admin-dash'), lab = take('adm-lab');
  dash[4] = 'work'; lab[4] = 'work';
  const hubs = HUBS.map(h => [h[0], h[1], h[2], [], h[3]]);
  const work = hubs.filter(n => n[4] === 'work'), dupHub = work.pop();
  NAV.unshift(dash, ...work, lab, dupHub, ...hubs.filter(n => n[4] === 'setup'));
  Object.assign(NAV_SHORT, { 'admin-dash': 'داشبورد', 'adm-lab': 'لابراتوار' });

  // the old pages that now live inside a hub (or under a new name) leave the admin menu
  const replaced = new Set(Object.keys(HUB_OF));
  const orig = NavCfg.items.bind(NavCfg);
  NavCfg.items = function (role, withHidden) {
    const list = orig(role, withHidden);
    if (role !== 'admin' || App.settings?.admin_hubs === '0') return list.filter(n => !HUBS.some(h => h[0] === n[0]));
    return list.filter(n => !replaced.has(n[0]));
  };
  // doctor work screens are not part of the admin menu (switch them on in Features if needed)
  NAV_DEFAULT_HIDDEN.admin.push('dr-queue', 'encounter', 'rx-list', 'templates', 'dr-stats');
  // the hubs and the new group names must not be switched off by mistake
  NAV_LOCKED.admin.push('a-settings', 'a-system');
})();

// opening an old page (dashboard buttons, Ctrl+K, links inside pages) opens its hub on that tab
(() => {
  const orig = go;
  go = function (page, params = {}) {
    if (hubsOn() && HUB_OF[page] && !(App.peek === page)) return orig(HUB_OF[page], { ...params, sub: page });
    return orig(page, params);
  };
})();

// ---------------------------------------------------------------- hub pages
function hubTabKey(m) { return m[0] + (m[2] ? ':' + (m[2].keep || m[2].drop || []).join('-') : ''); }
for (const [hub, label, ic, , desc, members] of HUBS) {
  Pages[hub] = {
    cur: null,
    async render(view, params = {}) {
      const want = params.sub && members.find(m => m[0] === params.sub || hubTabKey(m) === params.sub);
      const m = want || members[0]; this.cur = m[0];
      view.innerHTML = `<div class="hubHead"><div><h1>${icon(ic, 22)} ${esc(label)}</h1><p>${esc(desc)}</p></div></div>
        <div class="tabs hubTabs${members.length < 2 ? ' hidden' : ''}">${members.map(x => `<button type="button" data-hub="${esc(hubTabKey(x))}" data-t="${esc(hubTabKey(x))}" class="${x === m ? 'on' : ''}">${esc(x[1])}</button>`).join('')}</div>
        <div class="hubBody"></div>`;
      $('.hubTabs', view).onclick = (e) => { const b = e.target.closest('[data-hub]'); if (b && !b.classList.contains('on')) go(hub, { sub: b.dataset.hub }); };
      const body = $('.hubBody', view);
      const { sub, ...rest } = params; void sub;
      await Pages[m[0]].render(body, rest);
      if (m[2]) hubFilterSettings(body, m[2]);
      // the inner page title is the tab name already
      const ph = $(':scope > .pageHead', body); if (ph && !$('.toolbar', ph)?.children.length) ph.remove();
    },
    onEvent(e) { const P = Pages[this.cur]; if (P && P.onEvent) P.onEvent(e); }
  };
}
// show only some tabs of the settings page (the rest stay saved as they are — the whole form is still sent)
function hubFilterSettings(root, f) {
  const bar = $('#stT', root); if (!bar) return;
  const btns = $$('button[data-t]', bar);
  const keep = btns.filter(b => f.keep ? f.keep.includes(b.dataset.t) : !(f.drop || []).includes(b.dataset.t));
  btns.forEach(b => { if (!keep.includes(b)) b.remove(); });
  if (keep.length) keep[0].click();
  if (keep.length < 2) bar.classList.add('hidden');
}

// ---------------------------------------------------------------- simpler dashboard
(() => {
  const P = Pages['admin-dash']; if (!P) return; const orig = P.render;
  P.render = async function (view, params) {
    await orig.call(this, view, params);
    if (!hubsOn() || App.settings?.dash_simple === '0') return;
    // shortcuts of the header → the new pages
    const quick = [['a-money', 'money', 'صندوق و حسابات'], ['a-people', 'users', 'کاربران'], ['a-settings', 'settings', 'تنظیمات'], ['a-print', 'print', 'طرح چاپ'], ['backup', 'database', 'پشتیبان'], ['a-system', 'shield', 'سیستم']];
    const q = $('.admQuick', view); if (q) q.innerHTML = quick.map(x => `<button type="button" data-go="${x[0]}">${icon(x[1], 20)}<span>${x[2]}</span></button>`).join('');
    // collect the "work in progress" rows and the third row of numbers into one "needs attention" list
    const items = [];
    $$('#pend .alertItem', view).forEach(el => {
      const v = $('span', el)?.textContent.trim() || '', l = $('b', el)?.textContent.trim() || '';
      const to = { 'rx-inbox': 'adm-pharmacy', medicines: 'adm-pharmacy', 'lab-inbox': 'adm-lab', 'lab-items': 'adm-lab', visits: 'cashier', cashier: 'cashier', ipd: 'cashier' }[el.dataset.go] || null;
      if (!/^0(\s|$|\s*\()/.test(v) && !/^0 —/.test(v)) items.push({ label: l, value: v, go: to, level: 'warn' });
    });
    let now = $('#k2', view)?.nextElementSibling;
    while (now && !now.classList.contains('grid')) now = now.nextElementSibling;   // skip the section title added in v1.6
    if (now && (now.querySelector('canvas') || now.id)) now = null;
    // remove: third row (now in the list), online stations (shown in the header), daily patients chart, old list
    now?.remove();
    const online = $('#online', view)?.closest('.card'); const chartCard = $('#c1', view)?.closest('.card');
    if (online) { const g = online.parentElement; online.remove(); g.classList.remove('g-21'); g.classList.add('g1'); }
    $('#c2', view)?.closest('.grid')?.remove();
    // titles above the rows
    $$('.admSec', view).forEach(e => e.remove());
    const sec = (t, before) => before?.insertAdjacentHTML('beforebegin', `<div class="admSec">${t}</div>`);
    sec('امروز', $('#k1', view));
    // "needs attention" card between today and this month
    $('#k1', view)?.insertAdjacentHTML('afterend', `<div class="admSec">نیازمند توجه</div><div class="card dashAttn" id="dashAttn"><div class="attnList" id="attnL"></div></div>`);
    sec('این ماه', $('#k2', view));
    if (chartCard) sec('عاید ۱۲ ماه', chartCard.parentElement);
    const draw = (extra = []) => {
      const all = [...extra, ...items];
      $('#attnL', view).innerHTML = all.length ? all.map(x => `<button type="button" class="attnItem ${x.level}" ${x.go ? `data-go="${esc(x.go)}"` : ''}>${icon(x.level === 'bad' ? 'alert' : x.level === 'warn' ? 'bell' : 'check', 16)}<span><b>${esc(x.label)}</b><small>${esc(x.value)}</small></span>${x.go ? icon('arrow', 14) : ''}</button>`).join('')
        : `<div class="attnOk">${icon('check', 18)} همه چیز مرتب است — کاری منتظر نیست.</div>`;
    };
    draw();
    try {
      const h = await API.get('/api/system/health');
      draw(h.checks.filter(c => c.level !== 'good').sort((a, b) => (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1)).map(c => ({ label: c.title, value: c.detail || '', level: c.level, go: /backup/.test(c.key) ? 'backup' : /weak_pw|no_admin/.test(c.key) ? 'users' : 'health' })));
    } catch (_) { }
  };
})();

// ---------------------------------------------------------------- switches in Settings → features (to go back to the old menu)
FEATURES[0][2].push(
  ['admin_hubs', 'پنل مدیریت ساده (صفحه‌های تب‌دار)', 'صفحه‌های مرتبط یکجا با تب نشان داده می‌شوند (مثلاً «سیستم و امنیت»). اگر خاموش شود، منوی قبلی با همه صفحه‌ها برمی‌گردد.', '1'],
  ['dash_simple', 'داشبورد ساده با لیست «نیازمند توجه»', 'اگر خاموش شود، داشبورد قبلی با همه چارت‌ها نشان داده می‌شود.', '1']);
