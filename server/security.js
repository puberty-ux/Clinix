// v1.9 security helpers: the server's own TLS certificate (HTTPS on the clinic network), encrypted backups,
// password rules and small crypto helpers. No outside packages: the certificate is written in DER by hand.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');
const randomHex = (n) => crypto.randomBytes(n).toString('hex');
function safeEqualHex(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length || !a.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

// ------------------------------------------------------------------ minimal DER writer
const der = {
  tlv(tag, body) {
    const len = body.length;
    let head;
    if (len < 0x80) head = Buffer.from([tag, len]);
    else { const b = []; let l = len; while (l > 0) { b.unshift(l & 0xff); l >>= 8; } head = Buffer.from([tag, 0x80 | b.length, ...b]); }
    return Buffer.concat([head, body]);
  },
  seq: (...items) => der.tlv(0x30, Buffer.concat(items)),
  set: (...items) => der.tlv(0x31, Buffer.concat(items)),
  int(buf) { if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]); return der.tlv(0x02, buf); },
  oid(s) {
    const p = s.split('.').map(Number); const out = [40 * p[0] + p[1]];
    for (const n of p.slice(2)) { const b = [n & 0x7f]; let v = n >> 7; while (v > 0) { b.unshift(0x80 | (v & 0x7f)); v >>= 7; } out.push(...b); }
    return der.tlv(0x06, Buffer.from(out));
  },
  utf8: (s) => der.tlv(0x0c, Buffer.from(s, 'utf8')),
  time(d) {   // UTCTime until 2049, GeneralizedTime after
    const p = (n) => String(n).padStart(2, '0');
    const y = d.getUTCFullYear(), body = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
    return y < 2050 ? der.tlv(0x17, Buffer.from(String(y).slice(2) + body)) : der.tlv(0x18, Buffer.from(y + body));
  },
  bits: (buf) => der.tlv(0x03, Buffer.concat([Buffer.from([0]), buf])),
  octets: (buf) => der.tlv(0x04, buf),
  explicit: (n, body) => der.tlv(0xa0 + n, body),
  bool: (v) => der.tlv(0x01, Buffer.from([v ? 0xff : 0]))
};

// self-signed ECDSA P-256 certificate for the clinic server (valid 20 years; stations pin its fingerprint)
function makeCertificate(commonName, altNames = []) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const algo = der.seq(der.oid('1.2.840.10045.4.3.2'));   // ecdsa-with-SHA256
  const name = der.seq(der.set(der.seq(der.oid('2.5.4.3'), der.utf8(commonName))), der.set(der.seq(der.oid('2.5.4.10'), der.utf8('Clinix'))));
  const now = new Date(Date.now() - 86400000), end = new Date(now); end.setUTCFullYear(end.getUTCFullYear() + 20);
  const serial = crypto.randomBytes(16); serial[0] &= 0x7f;
  const san = altNames.map(a => /^\d+\.\d+\.\d+\.\d+$/.test(a) ? der.tlv(0x87, Buffer.from(a.split('.').map(Number))) : der.tlv(0x82, Buffer.from(a, 'ascii')));
  const ext = der.explicit(3, der.seq(
    der.seq(der.oid('2.5.29.19'), der.bool(true), der.octets(der.seq())),                                  // basicConstraints CA:false
    der.seq(der.oid('2.5.29.15'), der.bool(true), der.octets(der.tlv(0x03, Buffer.from([7, 0x80])))),      // keyUsage digitalSignature
    der.seq(der.oid('2.5.29.37'), der.octets(der.seq(der.oid('1.3.6.1.5.5.7.3.1')))),                      // extKeyUsage serverAuth
    ...(san.length ? [der.seq(der.oid('2.5.29.17'), der.octets(der.seq(...san)))] : [])                      // subjectAltName
  ));
  const tbs = der.seq(der.explicit(0, der.int(Buffer.from([2]))), der.int(serial), algo, name, der.seq(der.time(now), der.time(end)), name,
    publicKey.export({ type: 'spki', format: 'der' }), ext);
  const sig = crypto.sign('sha256', tbs, privateKey);
  const cert = der.seq(tbs, algo, der.bits(sig));
  const pem = (label, buf) => `-----BEGIN ${label}-----\n${buf.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
  return { cert: pem('CERTIFICATE', cert), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// fingerprint helpers: hex SHA-256 of the DER certificate, and a short form people can compare by eye
function certFingerprint(pemCert) { return new crypto.X509Certificate(pemCert).fingerprint256.replace(/:/g, '').toUpperCase(); }
const shortFp = (hex) => String(hex || '').toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 16).match(/.{1,4}/g)?.join('-') || '';

// load (or create once) the server certificate in <dataDir>/tls
function loadTls(dataDir, log = () => { }) {
  const dir = path.join(dataDir, 'tls');
  const cf = path.join(dir, 'server.crt'), kf = path.join(dir, 'server.key');
  if (!fs.existsSync(cf) || !fs.existsSync(kf)) {
    fs.mkdirSync(dir, { recursive: true });
    const ips = []; for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' || a.family === 4) ips.push(a.address);
    const { cert, key } = makeCertificate('Clinix ' + os.hostname(), ['localhost', os.hostname().replace(/[^\w.-]/g, '') || 'clinix', ...ips]);
    fs.writeFileSync(kf, key, { mode: 0o600 }); fs.writeFileSync(cf, cert);
    log('created the server certificate');
  }
  const cert = fs.readFileSync(cf, 'utf8'), key = fs.readFileSync(kf, 'utf8');
  return { cert, key, fingerprint: certFingerprint(cert) };
}

// ------------------------------------------------------------------ encrypted backups (AES-256-GCM)
const MAGIC = Buffer.from('ACDBENC1');
function backupKey(dataDir) {
  const f = path.join(dataDir, 'backup.key');
  if (!fs.existsSync(f)) { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(f, crypto.randomBytes(32), { mode: 0o600 }); }
  const k = fs.readFileSync(f); if (k.length !== 32) throw new Error('backup.key is damaged');
  return k;
}
function encrypt(buf, key) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}
const isEncrypted = (buf) => Buffer.isBuffer(buf) && buf.length > 36 && buf.subarray(0, 8).equals(MAGIC);
function decrypt(buf, key) {
  const iv = buf.subarray(8, 20), tag = buf.subarray(20, 36), body = buf.subarray(36);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]);
}
// recovery code = the backup key written in groups (to restore on another computer)
const recoveryCode = (key) => key.toString('hex').toUpperCase().match(/.{1,8}/g).join('-');
function keyFromRecovery(code) {
  const hex = String(code || '').replace(/[^0-9a-f]/gi, '');
  if (hex.length !== 64) throw new Error('کد بازیابی باید ۶۴ حرف (۸ گروه) باشد');
  return Buffer.from(hex, 'hex');
}

// ------------------------------------------------------------------ password rules
const COMMON = new Set(['1234', '12345', '123456', '1234567', '12345678', '123456789', '1111', '111111', '0000', '000000', 'password', 'admin', 'admin123', 'qwerty', 'abc123', '1q2w3e', 'clinic', 'clinix', 'pass', 'test']);
function passwordProblem(pw, { role, username } = {}) {
  pw = String(pw || '');
  const min = role === 'admin' ? 8 : 6;
  if (pw.length < min) return `رمز باید حداقل ${min} حرف باشد`;
  if (COMMON.has(pw.toLowerCase())) return 'این رمز خیلی ساده و معروف است';
  if (username && pw.toLowerCase() === String(username).toLowerCase()) return 'رمز نباید مثل نام کاربری باشد';
  if (/^(.)\1+$/.test(pw)) return 'رمز نباید فقط یک حرف تکراری باشد';
  if (/^\d+$/.test(pw) && role === 'admin') return 'رمز مدیر باید حرف هم داشته باشد، نه فقط عدد';
  return null;
}

module.exports = { sha256, randomHex, safeEqualHex, makeCertificate, certFingerprint, shortFp, loadTls, backupKey, encrypt, decrypt, isEncrypted, recoveryCode, keyFromRecovery, passwordProblem };
