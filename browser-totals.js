'use strict';
// Повний розмір файлів, що зараз завантажуються в браузерах на основі Chromium
// (Chrome, Edge, Brave, Opera, Vivaldi, Яндекс). Сам файл .crdownload розміру не знає,
// а браузер записує його в свою історію (SQLite, таблиця downloads). Читаємо копію бази
// вбудованим sql.js — без зовнішніх залежностей. Firefox загальний розмір не записує.
const fs = require('fs');
const path = require('path');
const os = require('os');

const LOCAL = process.env.LOCALAPPDATA || '';
const ROAMING = process.env.APPDATA || '';
const ROOTS = [
  [LOCAL, 'Google', 'Chrome', 'User Data'],
  [LOCAL, 'Microsoft', 'Edge', 'User Data'],
  [LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data'],
  [LOCAL, 'Vivaldi', 'User Data'],
  [LOCAL, 'Yandex', 'YandexBrowser', 'User Data'],
  [LOCAL, 'Chromium', 'User Data'],
  [ROAMING, 'Opera Software', 'Opera Stable'],
  [ROAMING, 'Opera Software', 'Opera GX Stable']
];

let SQL = null, sqlFailed = false, lastErr = '';
async function sqlJs() {
  if (SQL || sqlFailed) return SQL;
  try {
    const dir = path.join(__dirname, 'vendor', 'sqljs');
    SQL = await require(path.join(dir, 'sql-wasm.js'))({ locateFile: f => path.join(dir, f) });
  } catch { sqlFailed = true; }
  return SQL;
}

// усі бази History (профілі Default, Profile 1…; в Opera — сама папка)
function historyFiles() {
  const out = [];
  for (const parts of ROOTS) {
    if (!parts[0]) continue;
    const root = path.join(...parts);
    let entries;
    try { entries = fs.readdirSync(root); } catch { continue; }
    if (entries.includes('History')) out.push(path.join(root, 'History'));
    for (const e of entries) if (/^(Default|Profile \d+)$/.test(e)) {
      const f = path.join(root, e, 'History');
      if (fs.existsSync(f)) out.push(f);
    }
  }
  return out;
}

const cache = new Map();   // шлях бази → { mtime, rows }
async function readRows(file) {
  let st;
  try { st = fs.statSync(file); } catch { return []; }
  // база змінюється лише коли браузер зберігає історію (раз на кілька секунд)
  const c = cache.get(file);
  if (c && c.mtime === st.mtimeMs) return c.rows;
  const S = await sqlJs();
  if (!S) return [];
  let buf;
  try {
    // Читаємо напряму: Node відкриває файл зі спільним доступом на читання й запис, тож
    // браузер, що тримає базу відкритою, не заважає (а CopyFile Windows тут відмовляє).
    buf = fs.readFileSync(file);
  } catch (e) {
    cache.set(file, { mtime: st.mtimeMs, rows: [], err: e.code || e.message });
    lastErr = `${path.basename(path.dirname(path.dirname(file)))}: ${e.code || e.message}`;
    return [];
  }
  let rows = [];
  let db = null;
  try {
    db = new S.Database(buf);
    // state 0 — у процесі; беремо й нещодавні, бо збереження в базу трохи запізнюється
    const r = db.exec('SELECT current_path, target_path, total_bytes, received_bytes, state FROM downloads ORDER BY id DESC LIMIT 40');
    rows = r[0] ? r[0].values.map(v => ({ current: String(v[0] || ''), target: String(v[1] || ''), total: Number(v[2]) || 0, received: Number(v[3]) || 0, state: Number(v[4]) })) : [];
  } catch (e) { lastErr = 'sqlite: ' + e.message; } finally { try { db && db.close(); } catch {} }
  cache.set(file, { mtime: st.mtimeMs, rows });
  return rows;
}

// partials: [{ id, path, size }] → { id: totalBytes }
async function lookup(partials) {
  const res = {};
  if (!partials.length || process.platform !== 'win32') return res;
  const files = historyFiles();
  const all = [];
  lastErr = '';
  for (const f of files) all.push(...await readRows(f));
  lookup.diag = { bases: files.length, rows: all.length, active: all.filter(r => r.state === 0).length, error: lastErr || (sqlFailed ? 'sql.js не завантажився' : '') };
  const norm = p => String(p).toLowerCase().replace(/\//g, '\\');
  for (const p of partials) {
    const P = norm(p.path), dir = norm(path.win32.dirname(p.path));
    let hit = all.find(r => r.total > 0 && norm(r.current) === P)
      || all.find(r => r.total > 0 && norm(r.target) + '.crdownload' === P)
      || all.find(r => r.total > 0 && norm(r.target) === P.replace(/\.(crdownload|opdownload|partial)$/, ''));
    // ще не перейменований «Unconfirmed 123.crdownload»: беремо незавершене завантаження в цю ж папку
    if (!hit) {
      const cand = all.filter(r => r.state === 0 && r.total > 0 && norm(path.win32.dirname(r.target || r.current)) === dir && r.total >= p.size);
      if (cand.length === 1) hit = cand[0];
    }
    if (hit) res[p.id] = hit.total;
  }
  return res;
}

module.exports = { lookup, historyFiles };
