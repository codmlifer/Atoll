'use strict';
// Стеження за завантаженнями браузерів у папці «Завантаження».
// Chrome / Edge / Opera / Brave пишуть «ім'я.crdownload», Firefox — «ім'я.part»,
// після завершення файл перейменовується на справжнє ім'я.
const fs = require('fs');
const path = require('path');

const PARTIAL_RE = /\.(crdownload|part|partial|download|opdownload)$/i;
const BROWSER_BY_EXT = { crdownload: 'Chromium', part: 'Firefox', partial: 'Edge', download: 'Safari', opdownload: 'Opera' };
const STALL_MS = 10 * 60 * 1000;     // не змінюється 10 хв — вважаємо покинутим

function create({ getFolders, onUpdate, onDone, log }) {
  const active = new Map();          // повний шлях частини → запис
  let timer = null, busy = false, firstScan = true;
  let seq = 0;

  function finalName(file) { return file.replace(PARTIAL_RE, ''); }
  function prettyName(file) {
    const base = finalName(file);
    // тимчасова назва Chrome до вибору імені: «Unconfirmed 123», «Не підтверджено 123»…
    return /^(Unconfirmed|Не\s?подтвержд\S*|Не\s?підтвердж\S*)\s+\d+$/i.test(base) ? '' : base;
  }

  function snapshot() {
    return [...active.values()].filter(d => d.visible).map(d => ({
      id: d.id, name: d.name, size: d.size, speed: d.speed, browser: d.browser, startedAt: d.startedAt, path: d.full
    }));
  }

  async function scanFolder(dir, seen) {
    let names;
    try { names = await fs.promises.readdir(dir); } catch { return; }
    for (const n of names) {
      if (!PARTIAL_RE.test(n)) continue;
      const full = path.join(dir, n);
      let st;
      try { st = await fs.promises.stat(full); } catch { continue; }
      if (!st.isFile()) continue;
      seen.set(full, { dir, file: n, size: st.size, mtime: st.mtimeMs });
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const folders = (getFolders() || []).filter(Boolean);
      const seen = new Map();
      for (const f of folders) await scanFolder(f, seen);
      const now = Date.now();
      let changed = false;

      // нові частини
      const appeared = [];
      for (const [full, s] of seen) {
        if (active.has(full)) continue;
        // при першому скануванні старі покинуті файли не показуємо
        if (firstScan && now - s.mtime > 120000) { active.set(full, { stale: true, full }); continue; }
        appeared.push([full, s]);
      }
      // зниклі частини: завершено, перейменовано або скасовано
      const vanished = [...active.entries()].filter(([full]) => !seen.has(full));

      for (const [full, d] of vanished) {
        active.delete(full);
        if (d.stale) continue;
        const target = path.join(path.dirname(full), finalName(path.basename(full)));
        let st = null;
        try { st = await fs.promises.stat(target); } catch {}
        if (st && st.isFile() && st.size > 0) {
          changed = true;
          onDone({ id: d.id, name: path.basename(target), path: target, size: st.size, browser: d.browser, ms: now - d.startedAt });
          continue;
        }
        // Chrome: «Unconfirmed 123.crdownload» → «ім'я.crdownload» — переносимо стан на нову частину
        const heir = appeared.find(([f, s]) => path.dirname(f) === path.dirname(full) && s.size >= d.size);
        if (heir) { heir[2] = d; continue; }
        // невеликий файл Chrome одразу перейменовує з тимчасової назви на справжню
        if (d.visible && !d.name) {
          const done = await recentFile(path.dirname(full), d.size, now);
          if (done) {
            changed = true;
            onDone({ id: d.id, name: path.basename(done.path), path: done.path, size: done.size, browser: d.browser, ms: now - d.startedAt });
            continue;
          }
        }
        if (d.visible) { changed = true; log && log('завантаження скасовано або перенесено:', d.name || full); }
      }

      for (const a of appeared) {
        const [full, s, prev] = a;
        const ext = (/\.([^.]+)$/.exec(s.file) || [])[1] || '';
        const d = prev ? { ...prev } : {
          id: 'dl' + (++seq) + '-' + now.toString(36),
          startedAt: now, browser: BROWSER_BY_EXT[ext.toLowerCase()] || '', size: s.size, speed: 0, samples: []
        };
        d.full = full;
        d.name = prettyName(s.file) || d.name || '';
        d.size = s.size; d.mtime = s.mtime;
        d.samples = d.samples || [];
        active.set(full, d);
        changed = true;
      }

      // оновлення розміру й швидкості
      for (const [full, s] of seen) {
        const d = active.get(full);
        if (!d || d.stale) continue;
        if (s.size !== d.size || s.mtime !== d.mtime) changed = true;
        d.size = s.size; d.mtime = s.mtime;
        d.samples.push([now, s.size]);
        while (d.samples.length > 2 && now - d.samples[0][0] > 4000) d.samples.shift();
        const [t0, b0] = d.samples[0];
        d.speed = now > t0 ? Math.max(0, (s.size - b0) / ((now - t0) / 1000)) : 0;
        if (now - s.mtime > STALL_MS) { d.stale = true; d.visible = false; changed = true; continue; }
        // Firefox створює порожній .part ще до вибору місця — показуємо, коли пішли дані або минула секунда
        if (!d.visible && (d.size > 0 || now - d.startedAt > 1500)) { d.visible = true; changed = true; }
      }

      firstScan = false;
      if (changed) onUpdate(snapshot());
      // поки щось качається — частіше
      schedule([...active.values()].some(d => d.visible) ? 700 : 1500);
    } catch (e) {
      log && log('завантаження: помилка стеження', e.message);
      schedule(3000);
    } finally { busy = false; }
  }

  // свіжий (до 10 с) звичайний файл у папці, не менший за вже скачане
  async function recentFile(dir, minSize, now) {
    let names;
    try { names = await fs.promises.readdir(dir); } catch { return null; }
    let best = null;
    for (const n of names) {
      if (PARTIAL_RE.test(n) || /\.tmp$/i.test(n)) continue;
      const full = path.join(dir, n);
      let st;
      try { st = await fs.promises.stat(full); } catch { continue; }
      if (!st.isFile() || st.size < minSize || now - st.mtimeMs > 10000) continue;
      if (!best || st.mtimeMs > best.mtime) best = { path: full, size: st.size, mtime: st.mtimeMs };
    }
    return best;
  }

  function schedule(ms) { clearTimeout(timer); timer = setTimeout(tick, ms); }
  return {
    start() { firstScan = true; schedule(500); },
    stop() { clearTimeout(timer); timer = null; active.clear(); },
    restart() { this.stop(); this.start(); },
    snapshot
  };
}

module.exports = { create, PARTIAL_RE };
