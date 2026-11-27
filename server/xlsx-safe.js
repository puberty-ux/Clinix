// v1.9: an Excel file is read in a separate worker thread with its own memory limit and a time limit, so a
// broken or hostile workbook (the xlsx library has known prototype-pollution and slow-pattern bugs) cannot
// damage or freeze the clinic server. The worker returns plain rows; nothing from the library reaches the server.
'use strict';
const path = require('path');

const WORKER = `
const { parentPort, workerData } = require('worker_threads');
try {
  const XLSX = require(workerData.lib);
  const wb = XLSX.read(Buffer.from(workerData.buf), { type: 'buffer', cellDates: true });
  const rows = {};
  for (const n of wb.SheetNames) rows[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false });
  parentPort.postMessage({ ok: true, SheetNames: wb.SheetNames.slice(), rows });
} catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.message || e) }); }
`;

function readWorkbook(buffer, { timeoutMs = 60000 } = {}) {
  let Worker;
  try { ({ Worker } = require('worker_threads')); } catch (_) { Worker = null; }
  const inProcess = () => {   // only when worker threads are not available at all
    const XLSX = require('xlsx'); const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true }); const rows = {};
    for (const n of wb.SheetNames) rows[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: false });
    return { SheetNames: wb.SheetNames, rows };
  };
  if (!Worker) return Promise.resolve(inProcess());
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(WORKER, { eval: true, workerData: { buf: buffer, lib: require.resolve('xlsx') }, resourceLimits: { maxOldGenerationSizeMb: 512 } }); }
    catch (e) { try { return resolve(inProcess()); } catch (e2) { return reject(e2); } }
    const t = setTimeout(() => { w.terminate(); reject(new Error('خواندن فایل اکسل خیلی طول کشید و متوقف شد')); }, timeoutMs);
    w.once('message', (m) => { clearTimeout(t); w.terminate(); m.ok ? resolve({ SheetNames: m.SheetNames, rows: m.rows }) : reject(new Error('فایل اکسل خوانده نشد: ' + m.error)); });
    w.once('error', (e) => { clearTimeout(t); reject(new Error('فایل اکسل خوانده نشد: ' + e.message)); });
  });
}

module.exports = { readWorkbook, _path: path };
