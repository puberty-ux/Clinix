// Small database test that also runs on old runtimes (Electron 22 / Node 16, the Windows 7 build):
// opens a new clinic database with whichever engine this runtime gets, writes, reopens and reads back.
// Usage: node scripts/enginetest.js   (or with ELECTRON_RUN_AS_NODE=1 npx electron scripts/enginetest.js)
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { ClinicDatabase } = require('../server/db');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acdb-engine-'));
  const file = path.join(dir, 'clinic.sqlite');
  let db = await new ClinicDatabase(file).open();
  const engine = db.engine;
  const pid = db.insert('patients', { code: db.nextCode('patient'), full_name: 'Engine test', sex: 'M' });
  db.transaction(() => { db.setSetting('engine_test', 'ok'); db.update('patients', pid, { phone: '0700' }); });
  assert.equal(db.exportBytes().subarray(0, 15).toString(), 'SQLite format 3');
  db.close();
  db = await new ClinicDatabase(file).open();
  assert.equal(db.getSetting('engine_test'), 'ok');
  assert.equal(db.get('SELECT phone FROM patients WHERE id=?', [pid]).phone, '0700');
  db.close();
  console.log(`database engine test passed (${engine}, ${process.versions.electron ? 'Electron ' + process.versions.electron : 'Node ' + process.version})`);
})().catch(e => { console.error('FAILED:', e.stack || e); process.exit(1); });
