// v1.9 security test: approved computers, HTTPS, server-decided stations, password rules, encrypted backups.
// The Admin program is this PC (127.0.0.1, plain HTTP). Station computers are simulated from other loopback
// addresses (127.0.0.2, 127.0.0.3), which the server treats as other computers on the network.
// Usage: node scripts/securitytest.js
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const assert = require('assert');
const { createServer } = require('../server');
const sec = require('../server/security');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acdb-sec-'));
const PORT = 8791;
let srv;
const ok = (m) => console.log('  ✓', m);

// one request; `from` = the computer it comes from; returns { status, json, headers, fp }
function call(method, url, { body, token, cookie, from = '127.0.0.1', plain = false } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const lib = plain ? http : https;
    const r = lib.request({ host: '127.0.0.1', port: PORT, path: url, method, localAddress: from, rejectUnauthorized: false, agent: false,
      headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(cookie ? { Cookie: cookie } : {}) } }, (res) => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks); let json = null; try { json = JSON.parse(raw.toString('utf8')); } catch (_) { }
        const fp = res.socket.getPeerCertificate ? (res.socket.getPeerCertificate().fingerprint256 || '').replace(/:/g, '') : null;
        resolve({ status: res.statusCode, json, raw, headers: res.headers, fp });
      });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const api = async (method, url, opts) => { const r = await call(method, url, opts); if (!r.json || !r.json.ok) { const e = new Error((r.json && r.json.error) || ('HTTP ' + r.status)); e.status = r.status; e.code = r.json && r.json.code; throw e; } return r.json.data; };
const local = (method, url, opts = {}) => api(method, url, { ...opts, plain: true, from: '127.0.0.1' });

// a station computer asks for approval, the admin approves its code, the station receives its key (cookie)
async function pair(adminToken, station, from) {
  const start = await api('POST', '/api/pair/start', { from, body: { station, name: station + ' PC', kind: 'app' } });
  assert.match(start.code, /^\d{6}$/);
  assert.equal((await api('POST', '/api/pair/status', { from, body: { id: start.id, poll: start.poll } })).status, 'pending');
  await local('POST', '/api/devices/approve', { token: adminToken, body: { code: start.code } });
  const st = await call('POST', '/api/pair/status', { from, body: { id: start.id, poll: start.poll } });
  assert.equal(st.json.data.status, 'approved');
  const sc = String(st.headers['set-cookie'] || ''); assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/);
  // the key is delivered only once
  const again = await call('POST', '/api/pair/status', { from, body: { id: start.id, poll: start.poll } });
  assert.ok(!again.headers['set-cookie'] && !(again.json && again.json.data && again.json.data.status === 'approved'));
  return sc.split(';')[0];
}

(async () => {
  srv = await createServer({ dataDir: dir, port: PORT, discovery: false, log: () => { } });
  console.log('server', PORT, dir);

  // ---- HTTPS on the network, plain HTTP only for this PC
  const ping = await call('GET', '/api/ping', { from: '127.0.0.2' });
  assert.equal(ping.status, 200); assert.equal(ping.fp, srv.fingerprint); assert.equal(ping.json.data.fp, sec.shortFp(srv.fingerprint));
  assert.equal(ping.json.data.first_run, false); ok(`HTTPS works; certificate ${sec.shortFp(srv.fingerprint)} is the one the server announces`);
  assert.equal((await call('GET', '/api/ping', { from: '127.0.0.2', plain: true })).status, 426);
  const redir = await call('GET', '/index.html', { from: '127.0.0.2', plain: true }); assert.equal(redir.status, 301); assert.match(redir.headers.location, /^https:\/\//);
  ok('plain HTTP from another computer: API refused (426), pages sent to HTTPS (301)');
  assert.equal((await call('GET', '/api/ping', { plain: true })).status, 200); ok('plain HTTP still works for the Admin program on this PC');
  assert.ok(!ping.headers['access-control-allow-origin']); assert.equal(ping.headers['x-content-type-options'], 'nosniff'); ok('no cross-site (CORS) access; security headers sent');

  // ---- unapproved computers get nothing
  const un = await call('POST', '/api/login', { from: '127.0.0.2', body: { username: 'admin', password: '1234', station: 'admin' } });
  assert.equal(un.status, 403); assert.equal(un.json.code, 'unpaired'); ok('an unapproved computer cannot log in, even claiming to be the admin station');
  assert.equal((await call('GET', '/api/bootstrap', { from: '127.0.0.2' })).json.code, 'unpaired'); ok('… nor read anything');
  assert.equal((await api('GET', '/api/device', { from: '127.0.0.2', query: {} })).need_pairing, true);
  await assert.rejects(api('POST', '/api/pair/start', { from: '127.0.0.2', body: { station: 'admin' } }), /نامعتبر/); ok('no computer can ask to become the admin station');

  // ---- admin on this PC: default password must be changed before anything else
  const A = (await local('POST', '/api/login', { body: { username: 'admin', password: '1234', station: 'admin' } })).token;
  await local('GET', '/api/bootstrap', { token: A });
  await assert.rejects(local('GET', '/api/devices', { token: A }), (e) => e.code === 'must_change'); ok('admin/1234 can only change the password');
  await assert.rejects(local('POST', '/api/change-password', { token: A, body: { old: '1234', new: '12345678' } }), /ساده/);
  await assert.rejects(local('POST', '/api/change-password', { token: A, body: { old: '1234', new: 'abc' } }), /حداقل 8/);
  await local('POST', '/api/change-password', { token: A, body: { old: '1234', new: 'Clinic#2026' } });
  await local('GET', '/api/devices', { token: A }); ok('weak passwords refused; after a strong one the admin can work');

  // ---- approve the lab computer with its code
  const labCookie = await pair(A, 'lab', '127.0.0.2');
  const dv = await api('GET', '/api/device', { from: '127.0.0.2', cookie: labCookie });
  assert.equal(dv.paired, true); assert.equal(dv.station, 'lab'); ok('lab computer approved with a 6-digit code; key arrives once as an HttpOnly cookie');
  const devs = await local('GET', '/api/devices', { token: A }); assert.equal(devs.devices.length, 1); assert.ok(!('key_hash' in devs.devices[0]) || devs.devices[0].key_hash === undefined); ok('device list does not show keys');

  // ---- the admin account never opens on a station computer
  await assert.rejects(api('POST', '/api/login', { from: '127.0.0.2', cookie: labCookie, body: { username: 'admin', password: 'Clinic#2026', station: 'admin' } }), /فقط در برنامه مدیر/);
  ok('admin username + password on the lab computer: refused (also when the program claims to be admin)');

  // ---- station users; the server decides the station
  await local('POST', '/api/users/save', { token: A, body: { username: 'lab', password: 'Lab#2026x', full_name: 'Lab', role: 'lab', active: 1 } });
  await local('POST', '/api/users/save', { token: A, body: { username: 'pharm', password: 'Pharm#2026', full_name: 'Pharm', role: 'pharmacy', active: 1 } });
  await assert.rejects(local('POST', '/api/users/save', { token: A, body: { username: 'weak', password: '1111', role: 'lab', active: 1 } }), /حداقل|ساده/); ok('users can not be created with weak passwords');
  await assert.rejects(api('POST', '/api/login', { from: '127.0.0.2', cookie: labCookie, body: { username: 'pharm', password: 'Pharm#2026', station: 'pharmacy' } }), /اجازه ورود/);
  ok('a pharmacy user cannot log in on the lab computer, whatever station the program claims');
  let L = await api('POST', '/api/login', { from: '127.0.0.2', cookie: labCookie, body: { username: 'lab', password: 'Lab#2026x', station: 'admin' } });
  assert.equal(L.user.station, 'lab'); L = L.token;
  await assert.rejects(api('GET', '/api/list/lab_tests', { from: '127.0.0.2', cookie: labCookie, token: L }), (e) => e.code === 'must_change');
  await api('POST', '/api/change-password', { from: '127.0.0.2', cookie: labCookie, token: L, body: { old: 'Lab#2026x', new: 'Lab#2026-new' } });
  await api('GET', '/api/list/lab_tests', { from: '127.0.0.2', cookie: labCookie, token: L }); ok('lab user logs in as lab (claim ignored) and must change the given password first');

  // ---- a stolen login token is useless elsewhere
  await assert.rejects(api('GET', '/api/me', { from: '127.0.0.3', token: L }), (e) => e.code === 'unpaired');
  const pharmCookie = await pair(A, 'pharmacy', '127.0.0.3');
  await assert.rejects(api('GET', '/api/me', { from: '127.0.0.3', cookie: pharmCookie, token: L }), /وارد شوید/);
  await assert.rejects(local('GET', '/api/me', { token: L }), /وارد شوید/); ok('the lab token does not work from another computer (unapproved, approved, or the server PC)');

  // ---- settings and secrets
  const boot = await api('GET', '/api/bootstrap', { from: '127.0.0.2', cookie: labCookie, token: L });
  assert.ok(!('report_secret' in boot.settings) && !('server_id' in boot.settings)); ok('report secret and server ID are not sent to stations');
  const k = await api('GET', '/api/lab/verify-key/LB-00001', { from: '127.0.0.2', cookie: labCookie, token: L });
  const legacy = crypto.createHmac('sha256', String(srv.db.getSetting('server_id'))).update('LB-00001').digest('hex').slice(0, 8).toUpperCase();
  assert.notEqual(k, legacy); ok('report QR key no longer comes from the broadcast server ID');

  // ---- no-finance users
  const stockCookie = await pair(A, 'stock', '127.0.0.4');
  await local('POST', '/api/users/save', { token: A, body: { username: 'acc', password: 'Stock#2026', full_name: 'Acc', role: 'stock', active: 1, no_finance: 1 } });
  srv.db.run("UPDATE users SET must_change=0 WHERE username='acc'");
  const S = (await api('POST', '/api/login', { from: '127.0.0.4', cookie: stockCookie, body: { username: 'acc', password: 'Stock#2026' } })).token;
  await assert.rejects(api('GET', '/api/reports/medicine-sales', { from: '127.0.0.4', cookie: stockCookie, token: S }), /مالی/);
  const dash = JSON.stringify(await api('GET', '/api/reports/dashboard', { from: '127.0.0.4', cookie: stockCookie, token: S }));
  assert.ok(!/profit|cost/i.test(dash)); ok('"no finance" user: profit report refused, profit and cost removed from the dashboard');

  // ---- revoke
  const labDev = (await local('GET', '/api/devices', { token: A })).devices.find(d => d.station === 'lab');
  await local('POST', '/api/devices/update/' + labDev.id, { token: A, body: { name: 'Lab front PC' } });
  await local('POST', '/api/devices/revoke/' + labDev.id, { token: A });
  assert.equal((await api('GET', '/api/device', { from: '127.0.0.2', cookie: labCookie })).need_pairing, true);
  await assert.rejects(api('GET', '/api/me', { from: '127.0.0.2', cookie: labCookie, token: L }), (e) => e.code === 'unpaired'); ok('a revoked computer and its logins stop at once');

  // ---- encrypted backups
  await local('POST', '/api/backups/now', { token: A });
  const files = fs.readdirSync(srv.backupDir); assert.ok(files.length && files.every(f => f.endsWith('.sqlite.enc')));
  const bk = fs.readFileSync(path.join(srv.backupDir, files[0])); assert.ok(sec.isEncrypted(bk)); assert.ok(!bk.includes(Buffer.from('SQLite format')));
  ok(`backups are encrypted (${files.length} file${files.length > 1 ? 's' : ''}, no readable database inside)`);
  assert.notEqual((await call('GET', '/api/backup/download?token=' + A, { plain: true })).status, 200); ok('the login token in a web address is not accepted any more');
  const tk = await local('POST', '/api/ticket', { token: A });
  assert.notEqual((await call('GET', '/api/backup/download?ticket=' + tk, { from: '127.0.0.2', cookie: stockCookie })).status, 200);
  assert.notEqual((await call('GET', '/api/list/patients?ticket=' + tk, { plain: true })).status, 200); ok('a ticket only works from the same computer, and only for downloads / live updates');
  const dl = await call('GET', '/api/backup/download?ticket=' + tk, { plain: true }); assert.ok(sec.isEncrypted(dl.raw)); ok('downloaded backup (with a ticket) is encrypted too');
  const big = await call('POST', '/api/login', { from: '127.0.0.4', cookie: stockCookie, body: { username: 'x'.repeat(200 * 1024), password: 'y' } });
  assert.notEqual(big.status, 200); ok('before login only small requests are read');
  await assert.rejects(local('POST', '/api/backups/recovery-code', { token: A, body: { password: 'wrong' } }), /نادرست/);
  const code = await local('POST', '/api/backups/recovery-code', { token: A, body: { password: 'Clinic#2026' } });
  assert.equal(sec.decrypt(bk, sec.keyFromRecovery(code)).subarray(0, 15).toString(), 'SQLite format 3'); ok('recovery code (asks the password again) opens the backup');
  const foreign = sec.encrypt(srv.db.exportBytes(), crypto.randomBytes(32)).toString('base64');
  await assert.rejects(local('POST', '/api/backups/restore', { token: A, body: { data: foreign } }), (e) => e.code === 'need_recovery'); ok('a backup from another PC asks for that PC\'s recovery code');
  await local('POST', '/api/backups/restore', { token: A, body: { name: files[0] } }); ok('restore from an encrypted backup works');

  // ---- the server PC itself: a station program there must be approved too
  await assert.rejects(local('POST', '/api/login', { body: { username: 'pharm', password: 'Pharm#2026', station: 'pharmacy' } }), (e) => e.code === 'unpaired');
  ok('a station program on the server PC also needs approval (only the Admin program is trusted there)');

  await srv.close();
  console.log('ALL SECURITY TESTS PASSED');
})().catch(async e => { console.error('FAILED:', e.stack || e); try { await srv?.close(); } catch (_) { } process.exit(1); });
