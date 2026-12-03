// Uploads the installers of a build to Google Drive and replaces the previous version.
//   Drive:  clinical database/
//             Windows 10-11/   Clinic-…-Setup-x.y.z.exe        (+ VERSION.txt)
//             Windows 7-8/     Clinic-…-Setup-x.y.z-Win7.exe   (+ VERSION.txt)
// New files are uploaded first; only when all of them arrived are the old ones moved to the Drive trash,
// so the folder is never empty. Runs in GitHub Actions (Node 20) with the secrets
// GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REFRESH_TOKEN (see docs/GOOGLE-DRIVE-SETUP.md).
// The access is "drive.file": this program can only see and change the files it created itself.
// Usage: node scripts/drive-upload.js <artifacts folder> <version>
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT_NAME = process.env.GDRIVE_FOLDER || 'clinical database';
const GROUPS = [
  { folder: 'Windows 10-11', match: (n) => /\.exe$/i.test(n) && !/-Win7\.exe$/i.test(n), note: 'برای ویندوز 10 و 11 (64 بیت). هر جا ممکن است همین نسخه را نصب کنید.' },
  { folder: 'Windows 7-8', match: (n) => /-Win7\.exe$/i.test(n), note: 'برای ویندوز 7 و 8 (32 و 64 بیت).' }
];
const CHUNK = Number(process.env.GDRIVE_CHUNK) || 16 * 1024 * 1024;
const G = process.env.GDRIVE_TEST_BASE || 'https://www.googleapis.com';   // only the self-test points this elsewhere
const OAUTH = process.env.GDRIVE_TEST_BASE ? G + '/token' : 'https://oauth2.googleapis.com/token';
const FOLDER = 'application/vnd.google-apps.folder';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let token = null;
async function getToken() {
  const { GDRIVE_CLIENT_ID: id, GDRIVE_CLIENT_SECRET: secret, GDRIVE_REFRESH_TOKEN: refresh } = process.env;
  const r = await fetch(OAUTH, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }) });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || r.status) + ' — check the three GDRIVE_ secrets (docs/GOOGLE-DRIVE-SETUP.md)');
  token = j.access_token;
}
async function api(method, url, { json, headers = {}, body, ok = [200] } = {}) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(url.startsWith('http') ? url : G + '/drive/v3/' + url, {
      method, headers: { Authorization: 'Bearer ' + token, ...(json ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}), ...headers }, body: json ? JSON.stringify(json) : body });
    if (ok.includes(r.status)) return r;
    if ((r.status >= 500 || r.status === 429) && attempt < 6) { await sleep(1000 * 2 ** attempt); continue; }
    throw new Error(`${method} ${url.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 300)}`);
  }
}
const q = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function listChildren(parent, extra = '') {
  const out = []; let page = '';
  do {
    const r = await (await api('GET', `files?q=${encodeURIComponent(`'${parent}' in parents and trashed=false${extra}`)}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=200${page ? '&pageToken=' + page : ''}`)).json();
    out.push(...r.files); page = r.nextPageToken || '';
  } while (page);
  return out;
}
async function folder(name, parent) {
  const found = (await listChildren(parent, ` and mimeType='${FOLDER}' and name='${q(name)}'`))[0];
  if (found) return found.id;
  const r = await (await api('POST', 'files?fields=id', { json: { name, mimeType: FOLDER, parents: [parent] } })).json();
  console.log(`created folder «${name}»`);
  return r.id;
}
// resumable upload in 16 MB pieces (works for big installers and survives short network errors)
async function upload(file, parent, mime = 'application/octet-stream') {
  const size = fs.statSync(file).size;
  const start = await api('POST', G + '/upload/drive/v3/files?uploadType=resumable&fields=id', {
    json: { name: path.basename(file), parents: [parent] }, headers: { 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) } });
  const session = start.headers.get('location');
  const fd = fs.openSync(file, 'r');
  try {
    let pos = 0, id = null;
    while (pos < size) {
      const len = Math.min(CHUNK, size - pos), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, pos);
      let done = false;
      for (let attempt = 1; !done; attempt++) {
        const r = await fetch(session, { method: 'PUT', headers: { 'Content-Length': String(len), 'Content-Range': `bytes ${pos}-${pos + len - 1}/${size}` }, body: buf });
        if (r.status === 308) { const rg = r.headers.get('range'); pos = rg ? Number(rg.split('-')[1]) + 1 : pos; done = true; }
        else if (r.ok) { id = (await r.json()).id; pos = size; done = true; }
        else if ((r.status >= 500 || r.status === 429) && attempt < 6) await sleep(1000 * 2 ** attempt);
        else throw new Error(`upload ${path.basename(file)} → ${r.status} ${(await r.text()).slice(0, 200)}`);
      }
      process.stdout.write(`  ${path.basename(file)} ${Math.round(pos * 100 / size)}%\r`);
    }
    console.log(`  uploaded ${path.basename(file)} (${(size / 1048576).toFixed(0)} MB)`);
    return id;
  } finally { fs.closeSync(fd); }
}
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);

(async () => {
  const [dir, version = ''] = process.argv.slice(2);
  if (!process.env.GDRIVE_CLIENT_ID || !process.env.GDRIVE_CLIENT_SECRET || !process.env.GDRIVE_REFRESH_TOKEN) {
    console.log('::notice::Google Drive upload skipped — the GDRIVE_ secrets are not set yet (docs/GOOGLE-DRIVE-SETUP.md).');
    return;
  }
  const files = walk(dir).filter(f => /\.exe$/i.test(f));
  if (!files.length) throw new Error('no installers found in ' + dir);
  await getToken();
  const root = await folder(ROOT_NAME, 'root');
  for (const g of GROUPS) {
    const mine = files.filter(f => g.match(path.basename(f))).sort();
    if (!mine.length) continue;
    const fid = await folder(g.folder, root);
    const old = (await listChildren(fid)).filter(f => f.mimeType !== FOLDER);
    console.log(`«${ROOT_NAME}/${g.folder}»: ${mine.length} new, ${old.length} old`);
    const fresh = [];
    for (const f of mine) fresh.push(await upload(f, fid));
    const txt = path.join(require('os').tmpdir(), 'VERSION.txt');
    fs.writeFileSync(txt, `Clinix ${version}\n${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC\n${g.note}\nاول برنامه مدیر (Clinic-Admin) را نصب کنید، بعد هر بخش را در کمپیوتر خودش.\n`);
    fresh.push(await upload(txt, fid, 'text/plain'));
    // everything arrived → the previous version goes to the Drive trash (it can be restored from there for 30 days)
    for (const o of old) { await api('PATCH', `files/${o.id}`, { json: { trashed: true } }); console.log(`  old → trash: ${o.name}`); }
  }
  console.log(`Google Drive «${ROOT_NAME}» now holds version ${version}.`);
})().catch(e => { console.error('::error::' + e.message); process.exit(1); });
