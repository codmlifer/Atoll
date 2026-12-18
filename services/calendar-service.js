'use strict';
// Календар і нагадування: підписки iCal, власні нагадування, сповіщення про події.
// Розбір iCal і повторюваних подій — у ../calendar.js.
const path = require('path');
const fs = require('fs');
const { app, ipcMain, net, shell } = require('electron');
const I18N = require('../src/i18n.js');
const Cal = require('../calendar.js');
const t = I18N.t;

const CAL_COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#f87171', '#22d3ee', '#fb923c'];
const CAL_REFRESH_MS = 15 * 60 * 1000;
const ICON = 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ef4444"/>' +
  '<rect x="8" y="18" width="48" height="38" rx="6" fill="#fff"/><rect x="18" y="10" width="5" height="12" rx="2.5" fill="#fff"/>' +
  '<rect x="41" y="10" width="5" height="12" rx="2.5" fill="#fff"/><g fill="#ef4444"><rect x="15" y="27" width="8" height="7" rx="2"/>' +
  '<rect x="28" y="27" width="8" height="7" rx="2"/><rect x="41" y="27" width="8" height="7" rx="2"/><rect x="15" y="40" width="8" height="7" rx="2"/>' +
  '<rect x="28" y="40" width="8" height="7" rx="2"/></g></svg>').toString('base64');

/**
 * ctx: {
 *   getSettings() — поточні налаштування (об'єкт у main.js перепризначається, тож лише через геттер),
 *   send(channel, data) — в острівець,
 *   sendSettingsWin(channel, data) — у вікно налаштувань, якщо відкрите,
 *   addToHistory(entry) — в історію сповіщень (повертає false, якщо такий ключ уже був),
 *   log(...a)
 * }
 */
function create(ctx) {
  const { send, sendSettingsWin, addToHistory, log } = ctx;
  const cs = () => ctx.getSettings().calendar;

  const calCacheFile = () => path.join(app.getPath('userData'), 'calendar-cache.json');
  const remindersFile = () => path.join(app.getPath('userData'), 'reminders.json');
  let calCache = {};          // id підписки → { events, fetchedAt, error, name }
  let reminders = [];         // власні нагадування: { id, text, at, created }
  let timer = null, refreshTimer = null;
  let lastSent = '';
  let refreshing = false;
  const fired = new Set();    // які нагадування вже показано
  const snoozed = new Map();  // ключ події → коли показати знову

  // перевірка налаштувань календаря з вікна налаштувань
  function clean(c) {
    const cur = { ...cs(), ...(c || {}) };
    const feeds = Array.isArray(cur.feeds) ? cur.feeds : [];
    cur.feeds = feeds.slice(0, 20).map((f, i) => ({
      id: /^[\w-]{1,40}$/.test(String(f.id || '')) ? String(f.id) : 'c' + Date.now().toString(36) + i,
      name: String(f.name || '').trim().slice(0, 60),
      url: String(f.url || '').trim().slice(0, 2000),
      color: /^#[0-9a-f]{6}$/i.test(String(f.color || '')) ? f.color : CAL_COLORS[i % CAL_COLORS.length],
      enabled: f.enabled !== false
    })).filter(f => /^(https?|webcal):\/\//i.test(f.url));
    cur.leadMin = [0, 1, 5, 10, 15, 30, 60].includes(Number(cur.leadMin)) ? Number(cur.leadMin) : 10;
    cur.compactNext = cur.compactNext !== false;
    cur.compactWindow = Math.max(5, Math.min(240, Math.round(Number(cur.compactWindow) || 60)));
    return cur;
  }

  function load() {
    try { calCache = JSON.parse(fs.readFileSync(calCacheFile(), 'utf8')) || {}; } catch { calCache = {}; }
    try { reminders = JSON.parse(fs.readFileSync(remindersFile(), 'utf8')); } catch { reminders = []; }
    if (!Array.isArray(reminders)) reminders = [];
    // нагадування й події, що вже минули до запуску, повторно не показуємо
    const now = Date.now();
    for (const o of occurrences(now - 86400000, now)) {
      if (o.start < now - 5 * 60000) { fired.add('soon|' + o.key); fired.add('now|' + o.key); }
    }
  }
  function saveCache() {
    try { fs.writeFileSync(calCacheFile(), JSON.stringify(calCache), 'utf8'); } catch (e) { log('календар: не вдалося зберегти кеш', e.message); }
  }
  function saveReminders() {
    try { fs.writeFileSync(remindersFile(), JSON.stringify(reminders), 'utf8'); } catch (e) { log('нагадування: не вдалося зберегти', e.message); }
  }

  async function fetchFeed(feed) {
    const url = feed.url.replace(/^webcal:\/\//i, 'https://');
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await net.fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Atoll/' + app.getVersion(), Accept: 'text/calendar, */*' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (text.length > 15 * 1024 * 1024) throw new Error(t('Календар завеликий'));
      if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error(t('Це не календар iCal (.ics)'));
      const events = Cal.parseICS(text);
      const name = (/^X-WR-CALNAME:(.*)$/mi.exec(text) || [])[1];
      return { events, name: name ? name.trim().slice(0, 60) : '', count: events.length };
    } finally { clearTimeout(tm); }
  }

  async function refresh(force) {
    if (refreshing) return;
    refreshing = true;
    try {
      const now = Date.now();
      const feeds = cs().feeds;
      for (const id of Object.keys(calCache)) if (!feeds.some(f => f.id === id)) delete calCache[id];
      for (const f of feeds.filter(f => f.enabled)) {
        const c = calCache[f.id];
        if (!force && c && c.url === f.url && now - (c.tryAt || c.fetchedAt || 0) < CAL_REFRESH_MS) continue;
        try {
          const r = await fetchFeed(f);
          calCache[f.id] = { url: f.url, events: r.events, name: r.name, fetchedAt: Date.now(), tryAt: Date.now(), error: '' };
          log('календар', f.name || f.id, ': подій', r.count);
        } catch (e) {
          const msg = e.name === 'AbortError' ? t('Час очікування вичерпано') : e.message;
          calCache[f.id] = { ...(c && c.url === f.url ? c : { events: [] }), url: f.url, tryAt: Date.now(), error: msg };
          log('календар', f.name || f.id, ': помилка', msg);
        }
      }
      saveCache();
    } finally { refreshing = false; }
    tick(true);
  }

  function occurrences(from, to) {
    const out = [];
    for (const f of cs().feeds) {
      if (!f.enabled) continue;
      const c = calCache[f.id];
      if (!c || !Array.isArray(c.events)) continue;
      try {
        for (const o of Cal.expand(c.events, from, to, f.id)) {
          o.color = f.color;
          o.calName = f.name || c.name || '';
          out.push(o);
        }
      } catch (e) { log('календар: помилка розгортання', f.id, e.message); }
    }
    for (const r of reminders) {
      if (r.at < from || r.at > to) continue;
      out.push({ key: 'rem|' + r.id, id: r.id, reminder: true, title: r.text, location: '', start: r.at, end: r.at, allDay: false, join: null, color: '#fbbf24', calName: t('Нагадування') });
    }
    return out.sort((a, b) => (a.start - b.start) || (b.allDay - a.allDay));
  }

  function payload() {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const items = occurrences(from, from + 8 * 86400000)
      .filter(o => o.allDay ? o.end > now.getTime() : Math.max(o.end, o.start) >= now.getTime() - 60000)
      .slice(0, 80);
    const c0 = cs();
    return {
      items,
      settings: { leadMin: c0.leadMin, compactNext: c0.compactNext, compactWindow: c0.compactWindow },
      hasFeeds: c0.feeds.length > 0,
      feeds: c0.feeds.map(f => {
        const c = calCache[f.id] || {};
        return { id: f.id, ok: !!c.fetchedAt && !c.error, error: c.error || '', count: (c.events || []).length, fetchedAt: c.fetchedAt || 0, name: c.name || '' };
      })
    };
  }

  const timeFmt = () => new Intl.DateTimeFormat(I18N.locale(), { hour: '2-digit', minute: '2-digit' });
  function when(o) {
    if (o.allDay) return t('Весь день');
    const f = timeFmt();
    return o.end > o.start ? `${f.format(o.start)}–${f.format(o.end)}` : f.format(o.start);
  }

  function alert(o, kind) {
    send('cal:alert', { ...o, kind, icon: ICON });
    // і в історію сповіщень — без окремого тосту
    const body = [kind === 'soon' ? t('Через {n} хв', { n: Math.max(1, Math.round((o.start - Date.now()) / 60000)) }) : (o.reminder ? '' : t('Починається зараз')),
      o.reminder ? '' : when(o), o.location].filter(Boolean).join(' · ');
    addToHistory({
      key: `cal|${kind}|${o.key}`, id: 0, appKey: 'atoll.calendar', aumid: '', kind: 'calendar',
      app: o.reminder ? t('Нагадування') : (o.calName || t('Календар')),
      title: o.title || t('Подія'), body, time: Date.now(), read: false, link: o.join || ''
    });
    log('календар: нагадування', kind, o.title);
  }

  function tick(forceSend) {
    const now = Date.now();
    // пора оновити підписки?
    if (cs().feeds.some(f => f.enabled && (!calCache[f.id] || now - (calCache[f.id].tryAt || 0) > CAL_REFRESH_MS))) refresh(false);

    const lead = cs().leadMin * 60000;
    for (const o of occurrences(now - 10 * 60000, now + Math.max(lead, 60000) + 60000)) {
      if (o.allDay) continue;
      const sn = snoozed.get(o.key);
      if (sn) {
        if (now >= sn) { snoozed.delete(o.key); alert(o, 'snooze'); }
        continue;
      }
      if (!o.reminder && lead > 0 && now >= o.start - lead && now < o.start - 30000 && !fired.has('soon|' + o.key)) {
        fired.add('soon|' + o.key);
        alert(o, 'soon');
      } else if (now >= o.start - 15000 && now < o.start + 5 * 60000 && !fired.has('now|' + o.key)) {
        fired.add('now|' + o.key);
        fired.add('soon|' + o.key);
        alert(o, 'now');
      }
    }
    // виконані нагадування прибираємо через годину
    const before = reminders.length;
    reminders = reminders.filter(r => r.at > now - 3600000);
    if (reminders.length !== before) saveReminders();

    const p = payload();
    const sig = JSON.stringify(p);
    if (forceSend || sig !== lastSent) {
      lastSent = sig;
      send('cal:state', p);
      sendSettingsWin('cal:state', p);
    }
  }

  // після зміни налаштувань: нові/змінені підписки — завантажуємо одразу
  function onSettingsChanged(prev, next) {
    const urls = f => (f || []).map(x => x.id + x.url + x.enabled).join('|');
    if (urls(next.feeds) !== urls(prev.feeds)) refresh(true);
    else tick(true);
  }

  function start() {
    refreshTimer = setTimeout(() => refresh(false), 2500);
    timer = setInterval(() => tick(false), 15000);
  }
  function stop() {
    clearTimeout(refreshTimer);
    clearInterval(timer);
  }

  ipcMain.handle('cal:get', () => payload());
  ipcMain.handle('cal:add-reminder', (_e, r) => {
    const text = String((r && r.text) || '').trim().slice(0, 200);
    const at = Number(r && r.at);
    if (!text) return { ok: false, error: t('Напишіть, про що нагадати') };
    if (!Number.isFinite(at) || at < Date.now() - 60000) return { ok: false, error: t('Час уже минув') };
    if (reminders.length >= 200) return { ok: false, error: t('Забагато нагадувань') };
    reminders.push({ id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, at, created: Date.now() });
    saveReminders();
    tick(true);
    return { ok: true };
  });
  ipcMain.on('cal:remove-reminder', (_e, id) => {
    reminders = reminders.filter(r => r.id !== id);
    saveReminders();
    tick(true);
  });
  ipcMain.on('cal:snooze', (_e, { key, min }) => {
    const m = Math.max(1, Math.min(120, Number(min) || 5));
    snoozed.set(String(key), Date.now() + m * 60000);
  });
  ipcMain.on('cal:open', (_e, url) => {
    if (/^https?:\/\//i.test(String(url || ''))) shell.openExternal(String(url));
  });
  ipcMain.handle('cal:refresh', async () => { await refresh(true); return payload(); });
  ipcMain.handle('cal:test', async (_e, url) => {
    url = String(url || '').trim();
    if (!/^(https?|webcal):\/\//i.test(url)) return { ok: false, error: t('Потрібне посилання, що починається з https:// або webcal://') };
    try {
      const r = await fetchFeed({ url });
      return { ok: true, count: r.count, name: r.name };
    } catch (e) {
      return { ok: false, error: e.name === 'AbortError' ? t('Час очікування вичерпано') : e.message };
    }
  });

  return { ICON, clean, load, refresh, tick, payload, onSettingsChanged, start, stop };
}

module.exports = { create, ICON };
