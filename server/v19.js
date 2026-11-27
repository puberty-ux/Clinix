// v1.9: approved computers ("devices"). Every station computer or browser is approved once by the admin with a
// 6-digit code; after that the server — not the program — decides which station a computer is.
'use strict';
const crypto = require('crypto');
const sec = require('./security');

const TABLES_V19 = `
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, station TEXT NOT NULL, kind TEXT, key_hash TEXT,
  ip TEXT, last_ip TEXT, last_seen TEXT, approved_by INTEGER, approved_at TEXT, revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS pair_requests (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, station TEXT NOT NULL, name TEXT, kind TEXT, ip TEXT,
  poll_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', device_id INTEGER, expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);`;

const STATION_NAMES = { stock: 'انبار و حسابات', reception: 'پذیرش', doctor: 'داکتر', pharmacy: 'دواخانه', lab: 'لابراتوار' };
const PAIR_TTL = 15 * 60 * 1000;

function registerV19({ route, need, db, audit, bus, UserError, clientIp, devices, fingerprint, setCookie, endSessionsWhere }) {
  const fail = (m, extra) => { throw Object.assign(new UserError(m), extra || {}); };
  const str = (v, n = 60) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
  const now = () => Date.now();
  const expireOld = () => db.run("UPDATE pair_requests SET status='expired' WHERE status='pending' AND expires_at < ?", [now()]);

  // ---------------------------------------------------------------- a computer asks to be approved (no login)
  route('POST', '/api/pair/start', ({ body, req }) => {
    expireOld();
    const station = String(body.station || '');
    if (!STATION_NAMES[station]) fail('بخش نامعتبر است (برنامه مدیر روی کمپیوتر سرور کار می‌کند و تأیید لازم ندارد)');
    const ip = clientIp(req);
    if (db.scalar("SELECT COUNT(*) FROM pair_requests WHERE status='pending' AND ip=?", [ip]) >= 3) fail('از این کمپیوتر چند درخواست باز وجود دارد؛ چند دقیقه صبر کنید.', { status: 429 });
    if (db.scalar("SELECT COUNT(*) FROM pair_requests WHERE status='pending'") >= 30) fail('درخواست‌های زیادی منتظر است؛ بعداً کوشش کنید.', { status: 429 });
    let code;
    do { code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); } while (db.get("SELECT 1 FROM pair_requests WHERE code=? AND status='pending'", [code]));
    const poll = sec.randomHex(16);
    const id = db.insert('pair_requests', { code, station, name: str(body.name) || (body.kind === 'app' ? 'کمپیوتر ' + STATION_NAMES[station] : 'مرورگر'), kind: body.kind === 'app' ? 'app' : 'browser', ip, poll_hash: sec.sha256(poll), expires_at: now() + PAIR_TTL });
    bus.emit({ type: 'pair:request', data: { id, station, ip }, roles: ['admin'] });
    return { id, poll, code, expires_in: PAIR_TTL / 1000, server_fp: fingerprint ? sec.shortFp(fingerprint) : null };
  });

  // the waiting computer asks whether it was approved; on approval it receives its key once, as a cookie
  // that page scripts cannot read (HttpOnly)
  route('POST', '/api/pair/status', ({ body, req, res }) => {
    const r = db.get('SELECT * FROM pair_requests WHERE id=?', [Number(body.id)]);
    if (!r || !sec.safeEqualHex(sec.sha256(String(body.poll || '')), r.poll_hash)) fail('درخواست پیدا نشد', { status: 404 });
    if (r.status === 'pending' && r.expires_at < now()) { db.run("UPDATE pair_requests SET status='expired' WHERE id=?", [r.id]); return { status: 'expired' }; }
    if (r.status !== 'approved') return { status: r.status };
    const d = db.get('SELECT * FROM devices WHERE id=? AND revoked_at IS NULL', [r.device_id]);
    if (!d) return { status: 'rejected' };
    const secret = sec.randomHex(32);
    db.update('devices', d.id, { key_hash: sec.sha256(secret), last_ip: clientIp(req), last_seen: nowStr() });
    db.run("UPDATE pair_requests SET status='delivered', poll_hash='' WHERE id=?", [r.id]);
    devices.changed();
    setCookie(res, req, `${d.id}.${secret}`);
    return { status: 'approved', station: d.station, name: d.name };
  });

  // ---------------------------------------------------------------- admin: approve with the code, rename, move, revoke
  route('GET', '/api/devices', ({ user }) => {
    need(user); expireOld();
    const online = devices.online();
    return {
      server_fp: fingerprint ? sec.shortFp(fingerprint) : null,
      devices: db.all('SELECT d.*, u.full_name approved_by_name FROM devices d LEFT JOIN users u ON u.id=d.approved_by ORDER BY d.revoked_at IS NOT NULL, d.station, d.name')
        .map(d => ({ ...d, key_hash: undefined, online: online.has('d' + d.id) })),
      pending: db.all("SELECT id, station, name, kind, ip, created_at, expires_at FROM pair_requests WHERE status='pending' ORDER BY id DESC")
    };
  });
  route('POST', '/api/devices/approve', ({ user, body, req }) => {
    need(user); expireOld();
    const code = String(body.code || '').replace(/\D/g, '');
    if (code.length !== 6) fail('کد ۶ رقمی را بنویسید');
    const r = db.get("SELECT * FROM pair_requests WHERE code=? AND status='pending'", [code]);
    if (!r) fail('این کد پیدا نشد یا وقتش تمام شده. در کمپیوتر بخش دوباره «درخواست تأیید» بزنید.');
    const station = STATION_NAMES[body.station] ? body.station : r.station;
    const name = str(body.name) || r.name;
    const id = db.insert('devices', { name, station, kind: r.kind, ip: r.ip, approved_by: user.id, approved_at: nowStr() });
    db.run("UPDATE pair_requests SET status='approved', device_id=? WHERE id=?", [id, r.id]);
    audit(user, 'approve_device', 'device', id, `${name} / ${station} / ${r.ip}`, req);
    return { id, name, station };
  });
  route('POST', '/api/devices/reject/:id', ({ user, params, req }) => {
    need(user); db.run("UPDATE pair_requests SET status='rejected' WHERE id=? AND status='pending'", [Number(params.id)]);
    audit(user, 'reject_device', 'pair_request', Number(params.id), '', req); return true;
  });
  route('POST', '/api/devices/update/:id', ({ user, params, body, req }) => {
    need(user);
    const d = db.get('SELECT * FROM devices WHERE id=? AND revoked_at IS NULL', [Number(params.id)]); if (!d) fail('کمپیوتر پیدا نشد');
    const upd = {}; if (body.name !== undefined) upd.name = str(body.name) || d.name;
    if (body.station !== undefined) { if (!STATION_NAMES[body.station]) fail('بخش نامعتبر'); upd.station = body.station; }
    db.update('devices', d.id, upd); devices.changed();
    if (upd.station && upd.station !== d.station) endSessionsWhere('d' + d.id);   // users there sign in again for the new section
    audit(user, 'update_device', 'device', d.id, JSON.stringify(upd), req); return true;
  });
  route('POST', '/api/devices/revoke/:id', ({ user, params, req }) => {
    need(user);
    const d = db.get('SELECT * FROM devices WHERE id=? AND revoked_at IS NULL', [Number(params.id)]); if (!d) fail('کمپیوتر پیدا نشد');
    db.update('devices', d.id, { revoked_at: nowStr(), key_hash: null }); devices.changed();
    endSessionsWhere('d' + d.id);
    audit(user, 'revoke_device', 'device', d.id, `${d.name} / ${d.station}`, req); return true;
  });

  function nowStr() { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; }
}

module.exports = { TABLES_V19, registerV19, STATION_NAMES };
