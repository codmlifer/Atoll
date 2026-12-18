'use strict';
// Віджети: текст пісні, скріншоти, мікрофон/камера, Bluetooth, гучність/яскравість, курси валют.
// Системні дані йдуть через окремий процес мосту (режим 'sys'), щоб не чекати в черзі за медіа.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, ipcMain, net, shell, dialog, clipboard } = require('electron');
const I18N = require('../src/i18n.js');
const { NativeBridge, nativeScriptPath } = require('./native-bridge.js');
const t = I18N.t;

const IS_WIN = process.platform === 'win32';

/**
 * ctx: {
 *   getSettings(), getMedia() — геттери, бо об'єкти в main.js перепризначаються,
 *   getSettingsWin() — батьківське вікно для діалогів вибору папки,
 *   send(channel, data), sendSettingsWin(channel, data), log(...a),
 *   onClipText() — у буфері новий текст, не позначений як приватний (необов'язково)
 * }
 */
function create(ctx) {
  const { send, sendSettingsWin, log } = ctx;
  const S = () => ctx.getSettings();

  const bridge = new NativeBridge(nativeScriptPath(), 'sys', log);
  const busy = { sys: false, priv: false, bt: false };
  let sysTimer = null, privTimer = null, btTimer = null, fxTimer = null, fxFirst = null;
  let ownVolAt = 0;   // острівець сам змінив гучність — своє табло не показуємо

  function prefs() {
    const s = S();
    return { lyrics: s.lyrics, shots: { enabled: s.shots.enabled }, privacy: s.privacy,
      bluetooth: s.bluetooth, osd: s.osd, fx: s.fx };
  }

  // ── Текст пісні (LRCLIB — відкрита база текстів із часовими мітками) ──
  const lyricsCacheFile = () => path.join(app.getPath('userData'), 'lyrics-cache.json');
  let lyricsCache = null, lyricsKey = '', lyricsNow = null;
  function loadLyricsCache() {
    if (lyricsCache) return;
    try { lyricsCache = JSON.parse(fs.readFileSync(lyricsCacheFile(), 'utf8')) || {}; } catch { lyricsCache = {}; }
  }
  function saveLyricsCache() {
    const keys = Object.keys(lyricsCache);
    if (keys.length > 300) keys.sort((a, b) => (lyricsCache[a].at || 0) - (lyricsCache[b].at || 0)).slice(0, keys.length - 300).forEach(k => delete lyricsCache[k]);
    try { fs.writeFileSync(lyricsCacheFile(), JSON.stringify(lyricsCache), 'utf8'); } catch {}
  }
  // назви з YouTube у браузері: «Виконавець - Пісня (Official Video)»
  function cleanTrack(title, artist, player) {
    let t0 = String(title || '').replace(/\s*[\(\[][^)\]]*(official|video|audio|lyric|visuali[sz]er|music video|mv|hd|4k|remaster)[^)\]]*[\)\]]/gi, '')
      .replace(/\s*\|.*$/, '').trim();
    let a = String(artist || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t0);
    if (m && (!a || t0.toLowerCase().startsWith(a.toLowerCase()) || /youtube|chrome|edge|firefox|opera/i.test(player || ''))) { a = m[1].trim(); t0 = m[2].trim(); }
    a = a.split(/\s*(?:,|&| feat\.? | ft\.? | x )\s*/i)[0];
    return { title: t0, artist: a };
  }
  function parseLrc(text) {
    const out = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      const tags = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
      if (!tags.length) continue;
      const txt = line.replace(/\[[^\]]*\]/g, '').trim();
      for (const m of tags) {
        const ms = (+m[1] * 60 + +m[2]) * 1000 + (m[3] ? Math.round(+('0.' + m[3]) * 1000) : 0);
        out.push([ms, txt]);
      }
    }
    return out.sort((a, b) => a[0] - b[0]);
  }
  async function lrclib(pathq) {
    const res = await net.fetch('https://lrclib.net' + pathq, { headers: { 'User-Agent': `Atoll/${app.getVersion()} (https://github.com/codmlifer/Atoll)` } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('LRCLIB ' + res.status);
    return res.json();
  }
  async function fetchLyrics(m) {
    const { title, artist } = cleanTrack(m.title, m.artist, m.app);
    if (!title) return { found: false };
    const key = (artist + '|' + title).toLowerCase();
    loadLyricsCache();
    const c = lyricsCache[key];
    if (c && (c.found || Date.now() - c.at < 86400000)) return c;
    let r = null;
    const q = new URLSearchParams({ track_name: title, artist_name: artist });
    if (m.album) q.set('album_name', m.album);
    if (m.duration > 0) q.set('duration', String(Math.round(m.duration)));
    try { r = await lrclib('/api/get?' + q); } catch (e) { log('текст пісні:', e.message); }
    if (!r || (!r.syncedLyrics && !r.plainLyrics)) {
      const sq = new URLSearchParams(artist ? { track_name: title, artist_name: artist } : { q: title });
      try {
        const list = await lrclib('/api/search?' + sq) || [];
        const dur = m.duration || 0;
        const ok = list.filter(x => !dur || !x.duration || Math.abs(x.duration - dur) < 6);
        r = ok.find(x => x.syncedLyrics) || ok.find(x => x.plainLyrics) || null;
      } catch (e) { log('текст пісні (пошук):', e.message); }
    }
    const res = r && (r.syncedLyrics || r.plainLyrics)
      ? { found: true, synced: r.syncedLyrics ? parseLrc(r.syncedLyrics) : [], plain: r.plainLyrics ? r.plainLyrics.split(/\r?\n/) : [], instrumental: !!r.instrumental, at: Date.now() }
      : { found: false, at: Date.now() };
    lyricsCache[key] = res;
    saveLyricsCache();
    log('текст пісні:', artist, '—', title, res.found ? (res.synced.length ? 'синхронізований' : 'без міток часу') : 'не знайдено');
    return res;
  }
  // викликається після кожного опитування медіа
  function onMedia() {
    const media = ctx.getMedia();
    if (!S().lyrics.enabled || !media.ok || !media.title) return;
    const key = `${media.title}|${media.artist}`;
    if (key === lyricsKey) return;
    lyricsKey = key;
    lyricsNow = { key, status: 'loading' };
    send('lyrics', lyricsNow);
    fetchLyrics(media).then(r => {
      if (lyricsKey !== key) return;
      lyricsNow = { key, status: r.found ? 'ok' : 'none', synced: r.synced || [], plain: r.plain || [] };
      send('lyrics', lyricsNow);
    }).catch(e => log('текст пісні:', e.message));
  }

  // ── Скріншоти: нове зображення в буфері обміну (Win+Shift+S, PrtSc, «Ножиці») ──
  let clipSeq = null, lastShotHash = '';
  const shots = new Map();     // id → { png, w, h, at, saved }
  function handleClipImage() {
    const img = clipboard.readImage();
    if (img.isEmpty()) return;
    const { width, height } = img.getSize();
    if (width < 32 || height < 32) return;
    const png = img.toPNG();
    const hash = crypto.createHash('sha1').update(png).digest('hex');
    if (hash === lastShotHash) return;
    lastShotHash = hash;
    const id = 's' + Date.now().toString(36);
    shots.set(id, { png, w: width, h: height, at: Date.now() });
    while (shots.size > 5) shots.delete(shots.keys().next().value);
    const thumb = (width / height > 2.6 ? img.resize({ width: 300 }) : img.resize({ height: 116 })).toDataURL();
    log('скріншот у буфері:', width + '×' + height);
    send('shot:new', { id, thumb, w: width, h: height });
  }
  function shotName(at) {
    const d = new Date(at), p = n => String(n).padStart(2, '0');
    return `${t('Знімок екрана')} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.png`;
  }
  const defaultShotFolder = () => path.join(app.getPath('pictures'), 'Screenshots');
  const shotFolder = () => S().shots.folder || defaultShotFolder();
  function saveShot(id, temp) {
    const s = shots.get(String(id));
    if (!s) return null;
    if (!temp && s.saved && fs.existsSync(s.saved)) return s.saved;
    const dir = temp ? path.join(app.getPath('temp'), 'atoll-shots') : shotFolder();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, shotName(s.at));
    fs.writeFileSync(file, s.png);
    if (!temp) s.saved = file;
    return file;
  }
  ipcMain.handle('shot:save', (_e, id) => {
    try { const f = saveShot(id, false); if (f) log('скріншот збережено:', f); return f ? { ok: true, path: f } : { ok: false }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.on('shot:show', (_e, id) => { const s = shots.get(String(id)); if (s && s.saved) shell.showItemInFolder(s.saved); });
  ipcMain.on('shot:open', (_e, id) => {
    try { const s = shots.get(String(id)); const f = (s && s.saved) || saveShot(id, true); if (f) shell.openPath(f); } catch (e) { log('скріншот:', e.message); }
  });
  ipcMain.on('shot:edit', (_e, id) => {
    try {
      const s = shots.get(String(id)); const f = (s && s.saved) || saveShot(id, true);
      if (f) spawn('mspaint.exe', [f], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) { log('скріншот:', e.message); }
  });
  ipcMain.handle('shot:pick-folder', async () => {
    const r = await dialog.showOpenDialog(ctx.getSettingsWin() || undefined, { properties: ['openDirectory'], defaultPath: shotFolder() });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });
  ipcMain.handle('shot:default-folder', () => defaultShotFolder());

  // ── Гучність і яскравість (своє табло замість стандартного) + буфер обміну ──
  let lastVol = null, lastMute = null, lastBr = null, osdHidden = false;
  async function sysTick() {
    if (busy.sys) return;
    busy.sys = true;
    const o = S().osd;
    const wantHide = !!(o.volume && o.hideNative);
    const arg = { br: !!o.brightness, hideOsd: wantHide, restoreOsd: !wantHide && osdHidden };
    const r = await bridge.request('tick ' + JSON.stringify(arg));
    busy.sys = false;
    if (!r || !r.ok) return;
    osdHidden = wantHide;
    // буфер обміну
    if (clipSeq === null) clipSeq = r.clipSeq;
    else if (r.clipSeq !== clipSeq) {
      clipSeq = r.clipSeq;
      if (r.clipImg && S().shots.enabled) { try { handleClipImage(); } catch (e) { log('скріншот:', e.message); } }
      // текст — в історію буфера, якщо програма-джерело не позначила його як приватний (паролі)
      else if (!r.clipImg && r.clipText && !r.clipPriv && ctx.onClipText) { try { ctx.onClipText(); } catch (e) { log('буфер обміну:', e.message); } }
    }
    // гучність
    if (typeof r.vol === 'number' && r.vol >= 0) {
      const changed = lastVol !== null && (Math.abs(r.vol - lastVol) > 0.004 || r.muted !== lastMute);
      lastVol = r.vol; lastMute = r.muted;
      if (changed && o.volume && Date.now() - ownVolAt > 1500) send('osd', { kind: 'vol', v: r.vol, muted: !!r.muted });
    }
    // яскравість
    if (typeof r.br === 'number' && r.br >= 0) {
      const changed = lastBr !== null && r.br !== lastBr;
      lastBr = r.br;
      if (changed && o.brightness) send('osd', { kind: 'br', v: r.br / 100 });
    }
  }

  // ── Мікрофон і камера ──
  let privNow = { mic: [], cam: [] };
  async function privTick() {
    const pv = S().privacy;
    if (busy.priv || !pv.enabled) {
      if (!pv.enabled && (privNow.mic.length || privNow.cam.length)) { privNow = { mic: [], cam: [] }; send('priv:state', privNow); }
      return;
    }
    busy.priv = true;
    const self = path.basename(process.execPath, '.exe').toLowerCase();
    const r = await bridge.request('privacy ' + self);
    busy.priv = false;
    if (!r || !r.ok) return;
    const next = { mic: (r.mic || []).filter(Boolean), cam: (r.cam || []).filter(Boolean) };
    if (JSON.stringify(next) !== JSON.stringify(privNow)) {
      const started = { mic: next.mic.filter(x => !privNow.mic.includes(x)), cam: next.cam.filter(x => !privNow.cam.includes(x)) };
      privNow = next;
      log('мікрофон:', next.mic.join(', ') || '—', '· камера:', next.cam.join(', ') || '—');
      send('priv:state', { ...privNow, started, toast: S().privacy.toast });
    }
  }

  // ── Bluetooth ──
  let btNow = null;           // null — ще не було першої відповіді (без тостів на старті)
  const btLow = new Set();
  function btKind(d) {
    const n = (d.name || '').toLowerCase();
    if (d.major === 4 || /buds|pods|head|ear|наушн|навушн|jbl|sony wh|wf-|bose|speaker|колонк|soundcore/.test(n)) return 'audio';
    if (/mouse|миш|мыш|mx master|keyboard|клав|keys/.test(n)) return /mouse|миш|мыш|master/.test(n) ? 'mouse' : 'keyboard';
    if (d.major === 2 || /phone|iphone|galaxy|pixel|redmi|xiaomi/.test(n)) return 'phone';
    if (/watch|band|годинн/.test(n)) return 'watch';
    if (/controller|gamepad|xbox|dualsense|джойст/.test(n)) return 'gamepad';
    return d.major === 5 ? 'keyboard' : 'other';
  }
  async function btTick() {
    if (busy.bt || !S().bluetooth.enabled) return;
    busy.bt = true;
    const r = await bridge.request('bt');
    busy.bt = false;
    if (!r || !r.ok || r.pending) return;
    const bs = S().bluetooth;
    const list = (r.devices || []).map(d => ({ id: d.id, name: d.name || 'Bluetooth', battery: d.battery >= 0 ? d.battery : null, kind: btKind(d) }));
    const prev = btNow;
    btNow = list;
    if (prev) {
      const t0 = bs.toast;
      for (const d of list) if (!prev.some(p => p.id === d.id)) { log('Bluetooth: підключено', d.name, d.battery != null ? d.battery + '%' : ''); if (t0) send('bt:event', { type: 'connected', device: d }); }
      for (const p of prev) if (!list.some(d => d.id === p.id)) { log('Bluetooth: відключено', p.name); if (t0) send('bt:event', { type: 'disconnected', device: p }); btLow.delete(p.id); }
      for (const d of list) {
        const low = d.battery != null && d.battery <= bs.lowAt;
        if (low && !btLow.has(d.id)) { btLow.add(d.id); send('bt:event', { type: 'low', device: d }); }
        else if (!low) btLow.delete(d.id);
      }
    } else list.forEach(d => { if (d.battery != null && d.battery <= bs.lowAt) btLow.add(d.id); });
    if (r.error) log('Bluetooth:', r.error);
    if (JSON.stringify(prev) !== JSON.stringify(list)) send('bt:state', list);
  }

  // ── Курси валют (офіційні курси НБУ) ──
  const FX_SYMBOL = { USD: '$', EUR: '€', GBP: '£', PLN: 'zł', JPY: '¥', CNY: '¥', CHF: '₣', CZK: 'Kč', UAH: '₴', TRY: '₺', ILS: '₪', INR: '₹', KZT: '₸', GEL: '₾', MDL: 'L', CAD: 'C$', AUD: 'A$', SEK: 'kr', NOK: 'kr', DKK: 'kr', HUF: 'Ft', RON: 'lei' };
  let fxData = null;   // { date, rates: {CC: {rate, name}}, prev: {CC: rate} }
  const fxFile = () => path.join(app.getPath('userData'), 'fx-cache.json');
  async function nbu(dateStr) {
    const url = 'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json' + (dateStr ? '&date=' + dateStr : '');
    const res = await net.fetch(url, { headers: { 'User-Agent': 'Atoll' } });
    if (!res.ok) throw new Error('НБУ ' + res.status);
    return res.json();
  }
  async function refreshFx() {
    if (!S().fx.enabled) return;
    try {
      const cur = await nbu();
      if (!Array.isArray(cur) || !cur.length) throw new Error('порожня відповідь');
      const rates = {};
      for (const x of cur) rates[x.cc] = { rate: x.rate, name: x.txt };
      const [d, m, y] = String(cur[0].exchangedate).split('.').map(Number);
      const prevDay = new Date(y, m - 1, d - 1);
      const ds = `${prevDay.getFullYear()}${String(prevDay.getMonth() + 1).padStart(2, '0')}${String(prevDay.getDate()).padStart(2, '0')}`;
      const prev = {};
      try { for (const x of await nbu(ds)) prev[x.cc] = x.rate; } catch {}
      fxData = { date: cur[0].exchangedate, rates, prev, at: Date.now() };
      try { fs.writeFileSync(fxFile(), JSON.stringify(fxData), 'utf8'); } catch {}
      log('курси НБУ на', fxData.date, ': валют', cur.length);
    } catch (e) {
      log('курси валют:', e.message);
      if (!fxData) { try { fxData = JSON.parse(fs.readFileSync(fxFile(), 'utf8')); } catch {} }
    }
    sendFx();
  }
  function fxPayload() {
    const f = S().fx;
    if (!fxData) return { enabled: f.enabled, items: [], all: [], base: f.base };
    const R = cc => cc === 'UAH' ? 1 : (fxData.rates[cc] && fxData.rates[cc].rate);
    const P = cc => cc === 'UAH' ? 1 : fxData.prev[cc];
    const base = R(f.base) ? f.base : 'UAH';
    const items = f.list.filter(cc => cc !== base && R(cc)).map(cc => {
      const v = R(cc) / R(base), pv = P(cc) && P(base) ? P(cc) / P(base) : null;
      return { cc, name: cc === 'UAH' ? t('Українська гривня') : fxData.rates[cc].name, sym: FX_SYMBOL[cc] || '', value: v, prev: pv };
    });
    const all = [{ cc: 'UAH', name: t('Українська гривня') }, ...Object.entries(fxData.rates).map(([cc, x]) => ({ cc, name: x.name }))]
      .sort((a, b) => a.cc.localeCompare(b.cc));
    return { enabled: f.enabled, date: fxData.date, base, baseSym: FX_SYMBOL[base] || base, items, all, compact: f.compact };
  }
  function sendFx() {
    const p = fxPayload();
    send('fx:state', p);
    sendSettingsWin('fx:state', p);
  }
  ipcMain.handle('fx:get', () => fxPayload());

  // ── Загальне ──
  // увесь стан — острівцю, що щойно завантажився
  function sendAll() {
    send('state:widgets', prefs());
    if (lyricsNow) send('lyrics', lyricsNow);
    send('priv:state', privNow);
    if (btNow) send('bt:state', btNow);
    send('fx:state', fxPayload());
  }
  function start() {
    if (!IS_WIN) return;
    bridge.start();
    sysTimer = setInterval(sysTick, 250);
    privTimer = setInterval(privTick, 1500);
    btTimer = setInterval(btTick, 4000);
    fxFirst = setTimeout(refreshFx, 4000);
    fxTimer = setInterval(refreshFx, 60 * 60 * 1000);
  }
  function stop() {
    [sysTimer, privTimer, btTimer, fxTimer].forEach(clearInterval);
    clearTimeout(fxFirst);
    bridge.stop();
  }
  // перевірка налаштувань віджетів (змінює clean на місці)
  function clean(c) {
    const s = S();
    const B = v => !!v;
    if ('lyrics' in c) { const l = { ...s.lyrics, ...c.lyrics }; c.lyrics = { enabled: B(l.enabled), compact: B(l.compact) }; }
    if ('shots' in c) {
      const sh = { ...s.shots, ...c.shots };
      c.shots = { enabled: B(sh.enabled), folder: typeof sh.folder === 'string' && (!sh.folder || path.isAbsolute(sh.folder)) ? sh.folder : '' };
    }
    if ('privacy' in c) { const p = { ...s.privacy, ...c.privacy }; c.privacy = { enabled: B(p.enabled), toast: B(p.toast) }; }
    if ('bluetooth' in c) {
      const b = { ...s.bluetooth, ...c.bluetooth };
      c.bluetooth = { enabled: B(b.enabled), toast: B(b.toast), lowAt: Math.max(5, Math.min(50, Math.round(Number(b.lowAt) || 15))) };
    }
    if ('osd' in c) { const o = { ...s.osd, ...c.osd }; c.osd = { volume: B(o.volume), brightness: B(o.brightness), hideNative: B(o.hideNative) }; }
    if ('fx' in c) {
      const f = { ...s.fx, ...c.fx };
      const cc = x => /^[A-Z]{3}$/.test(String(x)) ? String(x) : null;
      const list = [...new Set((Array.isArray(f.list) ? f.list : []).map(cc).filter(Boolean))].slice(0, 12);
      c.fx = { enabled: B(f.enabled), base: cc(f.base) || 'UAH', list, compact: f.compact && list.includes(f.compact) ? f.compact : '' };
    }
  }
  // після збереження налаштувань
  function after(c) {
    const s = S();
    if (['lyrics', 'shots', 'privacy', 'bluetooth', 'osd', 'fx'].some(k => k in c)) send('state:widgets', prefs());
    if ('lyrics' in c && s.lyrics.enabled) { lyricsKey = ''; onMedia(); }
    if ('fx' in c) { if (s.fx.enabled && !fxData) refreshFx(); else sendFx(); }
    if ('bluetooth' in c && !s.bluetooth.enabled) { btNow = null; send('bt:state', []); }
  }

  return {
    onMedia, sendAll, start, stop, clean, after,
    markOwnVolume() { ownVolAt = Date.now(); },
    restartBridge() { bridge.restart(); }
  };
}

module.exports = { create };
