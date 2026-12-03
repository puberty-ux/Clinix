// v1.7: duplicate patients and merging, active sessions (sign a computer out), system health.
'use strict';
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------- name normalising for duplicate search
// Persian / Arabic letters that look the same are unified, spaces, ZWNJ and diacritics removed, digits made Latin.
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹', AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
function normName(s) {
  return String(s || '').toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[ةۀ]/g, 'ه').replace(/[أإآٱ]/g, 'ا').replace(/ؤ/g, 'و')
    .replace(/[ً-ْٰـ]/g, '')       // harakat, superscript alef, tatweel
    .replace(/[\s‌‏‎.\-_،,]+/g, '');
}
function normPhone(s) {
  let d = String(s || '').replace(/[۰-۹]/g, c => FA_DIGITS.indexOf(c)).replace(/[٠-٩]/g, c => AR_DIGITS.indexOf(c)).replace(/\D/g, '');
  if (d.startsWith('0093')) d = d.slice(4); else if (d.startsWith('93') && d.length === 11) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  return d.length >= 7 ? d : '';
}
const normId = (s) => String(s || '').replace(/[۰-۹]/g, c => FA_DIGITS.indexOf(c)).replace(/[٠-٩]/g, c => AR_DIGITS.indexOf(c)).replace(/[^0-9a-z]/gi, '').toLowerCase();

// fields of the patient that are copied from the removed file when the kept file has them empty
const FILL_FIELDS = ['father_name', 'birth_date', 'phone', 'address', 'tazkira', 'blood_group', 'emergency_name', 'emergency_phone', 'insurance', 'insurance_no'];
// free-text fields that are joined so nothing written about the patient is lost
const JOIN_FIELDS = ['allergies', 'chronic_diseases', 'past_history', 'family_history', 'current_medications', 'notes'];

function registerV17({ route, need, db, ops, audit, bus, UserError, version, startedAt, backupDir, sessionTools, clients, autoBackup }) {
  const fail = (m) => { throw new UserError(m); };

  // v1.8 (once): the doctor work screens leave the admin menu also where the admin already saved his own menu
  if (!db.getSetting('v18_admin_menu')) {
    try {
      const cfg = JSON.parse(db.getSetting('nav_config', '{}') || '{}');
      if (cfg.admin && Array.isArray(cfg.admin.hidden)) {
        for (const p of ['dr-queue', 'encounter', 'rx-list', 'templates', 'dr-stats']) if (!cfg.admin.hidden.includes(p)) cfg.admin.hidden.push(p);
        db.setSetting('nav_config', JSON.stringify(cfg));
      }
    } catch (_) { }
    db.setSetting('v18_admin_menu', '1');
  }

  // every table that keeps a patient_id (found from the database itself, so tables added later are included)
  const patientTables = () => db.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> 'patients'")
    .map(r => r.name).filter(t => db.columns(t).includes('patient_id'));

  // ================================================================ duplicate patients
  route('GET', '/api/patients/duplicates', ({ user }) => {
    need(user, 'reception');
    const rows = db.all('SELECT id, code, full_name, father_name, sex, birth_date, phone, tazkira, address, created_at FROM patients');
    const visits = new Map(db.all('SELECT patient_id, COUNT(*) c, MAX(visit_date) last FROM visits GROUP BY patient_id').map(r => [r.patient_id, r]));
    const groups = new Map();   // key → { reason, ids:Set }
    const add = (key, reason, id) => { if (!key) return; let g = groups.get(key); if (!g) groups.set(key, g = { reason, ids: new Set() }); g.ids.add(id); };
    for (const p of rows) {
      const n = normName(p.full_name), f = normName(p.father_name);
      if (n && f) add('nf|' + n + '|' + f, 'name', p.id);
      const ph = normPhone(p.phone); if (ph && n) add('ph|' + ph + '|' + n, 'phone', p.id);
      const tz = normId(p.tazkira); if (tz.length >= 4) add('tz|' + tz, 'tazkira', p.id);
    }
    const byId = new Map(rows.map(p => [p.id, p]));
    const seen = new Set(ignored()), out = [];
    for (const g of groups.values()) {
      if (g.ids.size < 2) continue;
      const ids = [...g.ids].sort((a, b) => a - b); const sig = ids.join(',');
      if (seen.has(sig)) continue; seen.add(sig);
      out.push({ reason: g.reason, patients: ids.map(id => ({ ...byId.get(id), visits: visits.get(id)?.c || 0, last_visit: visits.get(id)?.last || null })) });
    }
    const order = { tazkira: 0, name: 1, phone: 2 };
    return out.sort((a, b) => order[a.reason] - order[b.reason] || b.patients.length - a.patients.length).slice(0, 500);
  });

  // groups the reception marked as "different people" are not shown again
  function ignored() { try { const a = JSON.parse(db.getSetting('dupe_ignored', '[]')); return Array.isArray(a) ? a : []; } catch (_) { return []; } }
  route('POST', '/api/patients/duplicates/ignore', ({ user, body, req }) => {
    need(user, 'reception');
    const ids = [...new Set((body.ids || []).map(Number).filter(Boolean))].sort((a, b) => a - b);
    if (ids.length < 2) fail('حداقل دو مریض لازم است');
    const list = ignored(); const sig = ids.join(',');
    if (!list.includes(sig)) { list.push(sig); db.setSetting('dupe_ignored', JSON.stringify(list.slice(-2000))); }
    audit(user, 'ignore_duplicate', 'patient', ids[0], sig, req);
    return true;
  });

  const counts = (pid) => {
    const o = {}; for (const t of patientTables()) { const c = db.scalar(`SELECT COUNT(*) FROM ${t} WHERE patient_id=?`, [pid]); if (c) o[t] = c; }
    return o;
  };
  const byCode = (c) => {
    c = String(c || '').trim(); if (!c) return 0;
    const r = db.get('SELECT id FROM patients WHERE code=? COLLATE NOCASE', [c]) || (/^\d+$/.test(c) ? db.get("SELECT id FROM patients WHERE code LIKE ? ORDER BY id LIMIT 1", ['%-' + c]) : null);
    if (!r) fail(`مریض با کد ${c} پیدا نشد`); return r.id;
  };
  const pair = (body) => {
    const keep = Number(body.keep) || byCode(body.keep_code), drop = Number(body.drop) || byCode(body.drop_code);
    if (!keep || !drop) fail('دو مریض را انتخاب کنید');
    if (keep === drop) fail('یک مریض با خودش یکجا نمی‌شود');
    const K = db.get('SELECT * FROM patients WHERE id=?', [keep]), D = db.get('SELECT * FROM patients WHERE id=?', [drop]);
    if (!K || !D) fail('مریض پیدا نشد');
    return { K, D };
  };
  route('GET', '/api/patients/merge-preview', ({ user, query }) => {
    need(user, 'reception');
    const { K, D } = pair(query);
    const fill = {}; for (const k of FILL_FIELDS) if (!K[k] && D[k]) fill[k] = D[k];
    return { keep: K, drop: D, keep_counts: counts(K.id), move: counts(D.id), fill, sex_differs: K.sex !== D.sex };
  });
  route('POST', '/api/patients/merge', ({ user, body, req }) => {
    need(user, 'reception');
    const { K, D } = pair(body);
    // merging cannot be undone → a copy of the database first (when daily backups are on)
    if (autoBackup && db.getSetting('auto_backup', '1') === '1') autoBackup(true);
    const moved = db.transaction(() => {
      const m = {};
      for (const t of patientTables()) {
        const before = db.scalar(`SELECT COUNT(*) FROM ${t} WHERE patient_id=?`, [D.id]); if (!before) continue;
        // a row that would break a UNIQUE rule (e.g. the same vaccine twice) stays with the kept file's own row
        db.run(`UPDATE OR IGNORE ${t} SET patient_id=? WHERE patient_id=?`, [K.id, D.id]);
        const left = db.scalar(`SELECT COUNT(*) FROM ${t} WHERE patient_id=?`, [D.id]);
        if (left) db.run(`DELETE FROM ${t} WHERE patient_id=?`, [D.id]);
        m[t] = before - left;
      }
      const upd = {};
      for (const k of FILL_FIELDS) if (!K[k] && D[k]) upd[k] = D[k];
      for (const k of JOIN_FIELDS) {
        const a = String(K[k] || '').trim(), b = String(D[k] || '').trim();
        if (b && !a.includes(b)) upd[k] = a ? `${a}\n${b}` : b;
      }
      const note = `یکجا شده با ${D.code} (${D.full_name})`;
      upd.notes = [upd.notes ?? K.notes, note].filter(Boolean).join('\n');
      upd.updated_at = ops.nowStr();
      db.update('patients', K.id, upd);
      db.run('DELETE FROM patients WHERE id=?', [D.id]);
      return m;
    });
    audit(user, 'merge', 'patient', K.id, `${D.code} → ${K.code} ${JSON.stringify(moved)}`, req);
    bus.emit({ type: 'patient:merged', data: { keep: K.id, drop: D.id, keep_code: K.code, drop_code: D.code } });
    return { keep: K.id, code: K.code, moved };
  });

  // ================================================================ active sessions (admin)
  route('GET', '/api/sessions', ({ user }) => {
    need(user);
    const live = new Map(); for (const c of clients.values()) live.set(c.user.sid, (live.get(c.user.sid) || 0) + 1);
    return db.all('SELECT s.token, s.station, s.ip, s.created_at, s.last_seen, u.id user_id, u.username, u.full_name, u.role FROM sessions s JOIN users u ON u.id=s.user_id ORDER BY IFNULL(s.last_seen, s.created_at) DESC')
      .map(s => ({ id: s.token.slice(0, 12), station: s.station, ip: s.ip, created_at: s.created_at, last_seen: sessionTools.lastSeen(s.token) || s.last_seen, user_id: s.user_id, username: s.username, full_name: s.full_name, role: s.role, online: live.has(s.token), mine: s.token === user.sid }));
  });
  route('POST', '/api/sessions/end', ({ user, body, req }) => {
    need(user);
    let tokens = [];
    if (body.id) tokens = db.all('SELECT token FROM sessions WHERE substr(token,1,12)=?', [String(body.id)]).map(r => r.token);
    else if (body.user_id) tokens = db.all('SELECT token FROM sessions WHERE user_id=?', [Number(body.user_id)]).map(r => r.token);
    else if (body.all_others) tokens = db.all('SELECT token FROM sessions WHERE token<>?', [user.sid]).map(r => r.token);
    tokens = tokens.filter(t => t !== user.sid);
    if (!tokens.length) fail(body.id ? 'این ورود پیدا نشد (یا ورود خود شماست)' : 'ورود دیگری وجود ندارد');
    for (const t of tokens) sessionTools.end(t);
    audit(user, 'end_sessions', 'session', null, String(tokens.length), req);
    return tokens.length;
  });

  // ================================================================ system health (admin)
  const weakCache = new Map();
  route('GET', '/api/system/health', ({ user }) => {
    need(user);
    const checks = [];   // { level: good | warn | bad, key, title, detail }
    const add = (level, key, title, detail = '') => checks.push({ level, key, title, detail });

    let integrity = 'ok'; try { integrity = String(db.scalar('PRAGMA quick_check') || 'ok'); } catch (e) { integrity = e.message; }
    integrity === 'ok' ? add('good', 'integrity', 'دیتابیس سالم است', 'PRAGMA quick_check') : add('bad', 'integrity', 'دیتابیس خراب شده', integrity.slice(0, 300));
    let fk = []; try { fk = db.all('PRAGMA foreign_key_check'); } catch (_) { }
    if (fk.length) add('warn', 'fk', `${fk.length} ارتباط شکسته در دیتابیس`, [...new Set(fk.map(r => r.table))].join(', '));

    // backups
    let backups = []; try { backups = fs.readdirSync(backupDir).filter(f => /\.sqlite(\.enc)?$/.test(f)).map(f => ({ f, t: fs.statSync(path.join(backupDir, f)).mtimeMs, size: fs.statSync(path.join(backupDir, f)).size })).sort((a, b) => b.t - a.t); } catch (_) { }
    const last = backups[0];
    const hours = last ? (Date.now() - last.t) / 3600000 : null;
    if (db.getSetting('auto_backup', '1') !== '1') add('bad', 'backup_off', 'پشتیبان خودکار خاموش است', 'قابلیت‌ها ← پشتیبان خودکار روزانه');
    if (!last) add('bad', 'backup_none', 'هیچ پشتیبانی وجود ندارد');
    else if (hours > 48) add('warn', 'backup_old', `آخرین پشتیبان ${Math.round(hours / 24)} روز پیش`, last.f);
    else add('good', 'backup', 'پشتیبان تازه است', `${last.f} · ${backups.length} فایل`);
    const extraDir = db.getSetting('backup_extra_dir', '');
    if (!extraDir) add('warn', 'backup_extra', 'کاپی دوم پشتیبان (USB / شبکه) تنظیم نشده', 'اگر هارد دیسک این کمپیوتر خراب شود، پشتیبان‌ها هم از بین می‌روند.');
    else { let ok = false; try { fs.accessSync(extraDir, fs.constants.W_OK); ok = true; } catch (_) { } ok ? add('good', 'backup_extra', 'کاپی دوم پشتیبان در دسترس است', extraDir) : add('bad', 'backup_extra', 'پوشه کاپی دوم پشتیبان در دسترس نیست', extraDir); }
    // v1.9: backups made before encryption may still sit unencrypted on the USB / network copy
    if (extraDir) { let plain = []; try { plain = fs.readdirSync(extraDir).filter(f => /^clinic-.*\.sqlite$/.test(f)); } catch (_) { } if (plain.length) add('warn', 'backup_plain', `${plain.length} پشتیبان قدیمی رمزگذاری نشده روی کاپی دوم (USB / شبکه)`, 'این فایل‌ها همه اطلاعات مریضان را بدون رمز دارند؛ از آن پوشه پاک کنید: ' + extraDir); }
    const devs = db.scalar('SELECT COUNT(*) FROM devices WHERE revoked_at IS NULL') || 0;
    add('good', 'devices', `${devs} کمپیوتر تأیید شده`, 'فقط این کمپیوترها (و برنامه مدیر روی همین سرور) به سیستم وصل می‌شوند؛ ارتباط رمزگذاری شده (HTTPS).');

    // security
    const admins = db.all("SELECT id, username, pass_hash, pass_salt FROM users WHERE active=1 AND role='admin'");
    const weak = [];
    // each guess costs a full password hash, so the answer is remembered until that user's password changes
    for (const u of db.all('SELECT id, username, pass_hash FROM users WHERE active=1')) {
      let c = weakCache.get(u.id);
      if (!c || c.hash !== u.pass_hash) { c = { hash: u.pass_hash, weak: ['1234', '1111', u.username].some(pw => db.checkPassword(u.id, pw)) }; weakCache.set(u.id, c); }
      if (c.weak) weak.push(u.username);
    }
    weak.length ? add('bad', 'weak_pw', `رمز ساده برای ${weak.length} کاربر`, weak.join('، ')) : add('good', 'weak_pw', 'کاربران رمز ساده ندارند');
    if (!admins.length) add('bad', 'no_admin', 'هیچ مدیر فعالی وجود ندارد');
    const idle = Number(db.getSetting('session_idle_days', '30'));
    if (!idle) add('warn', 'session_idle', 'ورودها هیچ وقت باطل نمی‌شوند', 'تنظیمات ← قابلیت‌ها ← مدت اعتبار ورود');
    const failed = db.scalar("SELECT COUNT(*) FROM audit_log WHERE action='login_failed' AND at >= datetime('now','localtime','-1 day')") || 0;
    if (failed >= 10) add('warn', 'failed', `${failed} ورود ناموفق در ۲۴ ساعت گذشته`, 'گزارش فعالیت‌ها ← login_failed');

    // disk
    let disk = null;
    try { if (fs.statfsSync) { const st = fs.statfsSync(path.dirname(db.file)); disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } } catch (_) { }
    if (disk) disk.free < 1024 ** 3 ? add('bad', 'disk', 'جای خالی هارد دیسک کم است', (disk.free / 1024 ** 3).toFixed(1) + ' GB') : add('good', 'disk', 'جای خالی هارد دیسک کافی است', (disk.free / 1024 ** 3).toFixed(1) + ' GB');

    let size = 0; try { size = fs.statSync(db.file).size; } catch (_) { }
    const tables = ['patients', 'visits', 'encounters', 'prescriptions', 'lab_requests', 'sales', 'medicines', 'purchases', 'audit_log']
      .map(t => { let c = null; try { c = db.scalar(`SELECT COUNT(*) FROM ${t}`); } catch (_) { } return { table: t, rows: c }; });
    const level = checks.some(c => c.level === 'bad') ? 'bad' : checks.some(c => c.level === 'warn') ? 'warn' : 'good';
    return { level, checks, version, node: process.versions.node, electron: process.versions.electron || null, started: startedAt, uptime_s: Math.round(process.uptime()),
      db: { file: db.file, size, schema: db.getSetting('schema_version'), engine: db.engine }, backups: backups.slice(0, 5).map(b => ({ name: b.f, at: new Date(b.t).toISOString(), size: b.size })),
      disk, tables, sessions: db.scalar('SELECT COUNT(*) FROM sessions'), online: clients.size, memory_mb: Math.round(process.memoryUsage().rss / 1048576) };
  });
}

module.exports = { registerV17, normName, normPhone };
