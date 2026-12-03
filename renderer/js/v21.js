/* v1.11: steadier and lighter screens.
   - long read-only tables show 300 rows at a time ("show more"), so a 5,000-row list does not freeze a weak PC
   - buttons that only have an icon get a name for screen readers (from their tooltip)
   - weak computers (≤ 2 GB, navigator.deviceMemory) get the light look: no blur, no hover shadows, no staggered entries
   Loaded after core.js; works for every page without changing it. */
'use strict';

(() => {
  try { if ((navigator.deviceMemory || 8) <= 2) document.documentElement.dataset.lowmem = '1'; } catch (_) { }

  // ---------------------------------------------------------------- long tables
  const STEP = 300, MIN = 400;
  function page(tbody) {
    if (tbody.dataset.paging === '1') return;
    const rows = tbody.rows; if (rows.length < MIN) return;
    if (tbody.closest('.modal, .noPaging') || tbody.querySelector('input, select, textarea')) return;   // forms keep every row
    const cols = Math.max(1, ...Array.from(tbody.closest('table').tHead?.rows[0]?.cells || [], () => 1).map((_, i, a) => a.length));
    const rest = document.createDocumentFragment();
    while (rows.length > STEP) rest.prepend(rows[rows.length - 1]);
    tbody.dataset.paging = '1';
    const more = document.createElement('tr'); more.className = 'moreRow';
    const draw = () => { more.innerHTML = `<td colspan="${cols}"><button type="button" class="btn sm">نمایش ${Math.min(STEP, rest.childNodes.length)} ردیف دیگر <small class="muted">(${rest.childNodes.length} باقی)</small></button></td>`; };
    draw(); tbody.appendChild(more);
    more.addEventListener('click', () => {
      const chunk = document.createDocumentFragment();
      for (let i = 0; i < STEP && rest.firstChild; i++) chunk.appendChild(rest.firstChild);
      more.before(chunk);
      if (rest.firstChild) draw(); else { more.remove(); }
    });
  }
  // icon-only buttons: name them from their tooltip
  function label(root) {
    for (const b of root.querySelectorAll('button:not([aria-label]), a.btn:not([aria-label])')) {
      if (b.textContent.trim()) continue;
      const t = b.getAttribute('title') || (b.matches('[data-close]') ? 'بستن' : '');
      if (t) b.setAttribute('aria-label', t);
    }
  }
  let queued = false; const dirty = new Set();
  const flush = () => {
    queued = false;
    for (const el of dirty) {
      if (!el.isConnected) continue;
      for (const tb of el.matches('tbody') ? [el] : el.querySelectorAll('table.t > tbody')) { if (tb.dataset.paging === '1' && !tb.querySelector(':scope > .moreRow')) delete tb.dataset.paging; page(tb); }
      label(el);
    }
    dirty.clear();
  };
  const mo = new MutationObserver((list) => {
    for (const m of list) if (m.addedNodes.length && m.target.nodeType === 1 && !m.target.closest('#printArea, .floatDD, #toasts')) dirty.add(m.target.closest('tbody') || m.target);
    if (!queued && dirty.size) { queued = true; requestAnimationFrame(flush); }
  });
  // the whole page is watched (the app rebuilds #view after login); work is batched to once per frame
  const start = () => mo.observe(document.body, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();

// ---------------------------------------------------------------- phones: the menu is a drawer
(() => {
  const phone = () => matchMedia('(max-width: 760px)').matches;
  const set = (open) => document.documentElement.classList.toggle('navOpen', !!open);
  document.addEventListener('click', (e) => {
    if (!phone()) return;
    if (e.target.closest('#navToggle')) { e.stopImmediatePropagation(); e.preventDefault(); set(!document.documentElement.classList.contains('navOpen')); return; }
    if (e.target.closest('#navBack') || e.target.closest('#sidebar .navItem')) set(false);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.documentElement.classList.contains('navOpen')) set(false); });
  const add = () => { if (!document.getElementById('navBack')) { const d = document.createElement('div'); d.id = 'navBack'; document.body.appendChild(d); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add, { once: true }); else add();
  matchMedia('(max-width: 760px)').addEventListener?.('change', () => set(false));
})();
