'use strict';
// Повітряна тривога для вибраної області (API alerts.in.ua).
// Токен — особистий для кожного користувача (видають за заявкою на alerts.in.ua/api-request):
// правила сервісу забороняють вшивати спільний токен у програму. Зберігається зашифрованим (safeStorage).
const path = require('path');
const fs = require('fs');
const { app, ipcMain, net, safeStorage } = require('electron');
const I18N = require('../src/i18n.js');
const t = I18N.t;

// Карта тривог тимчасово вимкнена: ймовірно, її буде оновлено прямо в додатку.
// Щоб увімкнути знову — поставте true (налаштування користувачів і токени збережені).
const AVAILABLE = false;

const API = 'https://api.alerts.in.ua/v1/alerts/active.json';
const POLL_MS = 20000;        // 3 запити на хвилину — з запасом під ліміт 8–10/хв
const BACKOFF_MS = 90000;     // після 429 чи помилки мережі

// UID областей з документації alerts.in.ua
const REGIONS = [
  ['29', 'Автономна Республіка Крим'], ['4', 'Вінницька область'], ['8', 'Волинська область'],
  ['9', 'Дніпропетровська область'], ['28', 'Донецька область'], ['10', 'Житомирська область'],
  ['11', 'Закарпатська область'], ['12', 'Запорізька область'], ['13', 'Івано-Франківська область'],
  ['31', 'м. Київ'], ['14', 'Київська область'], ['15', 'Кіровоградська область'],
  ['16', 'Луганська область'], ['27', 'Львівська область'], ['17', 'Миколаївська область'],
  ['18', 'Одеська область'], ['19', 'Полтавська область'], ['5', 'Рівненська область'],
  ['30', 'м. Севастополь'], ['20', 'Сумська область'], ['21', 'Тернопільська область'],
  ['22', 'Харківська область'], ['23', 'Херсонська область'], ['3', 'Хмельницька область'],
  ['24', 'Черкаська область'], ['26', 'Чернівецька область'], ['25', 'Чернігівська область']
].map(([id, name]) => ({ id, name }));

const ICON = 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#dc2626"/>' +
  '<path d="M20 44V32a12 12 0 0 1 24 0v12z" fill="#fff"/><rect x="14" y="44" width="36" height="7" rx="3" fill="#fff"/>' +
  '<path d="M32 9v6M14 16l4 4M50 16l-4 4" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>').toString('base64');

const regionName = id => { const r = REGIONS.find(x => x.id === String(id)); return r ? t(r.name) : ''; };

function fmtDur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return t('{n} хв', { n: m });
  return t('{h} год {m} хв', { h: Math.floor(m / 60), m: m % 60 });
}

/**
 * Які тривоги стосуються області. alerts — масив з API.
 * → { active, partial, places: [назви районів/громад], startedAt }
 */
function evaluate(alerts, uid, withPartial) {
  uid = String(uid);
  const mine = (alerts || []).filter(a => a && a.alert_type === 'air_raid' &&
    (String(a.location_uid) === uid || String(a.location_oblast_uid) === uid));
  const whole = mine.filter(a => String(a.location_uid) === uid);
  const parts = mine.filter(a => String(a.location_uid) !== uid);
  const ts = a => Date.parse(a.started_at) || Date.now();
  if (whole.length) return { active: true, partial: false, places: [], startedAt: Math.min(...whole.map(ts)) };
  if (withPartial && parts.length) {
    return { active: true, partial: true, places: [...new Set(parts.map(a => a.location_title).filter(Boolean))].slice(0, 6), startedAt: Math.min(...parts.map(ts)) };
  }
  return { active: false, partial: false, places: [], startedAt: 0 };
}

/**
 * ctx: { getSettings(), send(channel, data), sendSettingsWin(channel, data), addToHistory(entry), log(...a) }
 */
function create(ctx) {
  const { send, sendSettingsWin, addToHistory, log } = ctx;
  const S = () => ctx.getSettings().alert;
  const tokenFile = () => path.join(app.getPath('userData'), 'alert-token.bin');

  let token = '';
  let timer = null;
  let lastModified = '';
  let lastAlerts = null;          // останній список з API
  let cur = null;                 // { active, partial, places, startedAt } — null до першої відповіді
  let status = { code: 'off', error: '', checkedAt: 0 };
  let failures = 0;

  function loadToken() {
    try {
      if (!fs.existsSync(tokenFile()) || !safeStorage.isEncryptionAvailable()) return;
      token = safeStorage.decryptString(fs.readFileSync(tokenFile())).trim();
    } catch (e) { log('тривога: не вдалося прочитати токен', e.message); }
  }
  function saveToken() {
    try {
      if (!token) { fs.rmSync(tokenFile(), { force: true }); return; }
      if (!safeStorage.isEncryptionAvailable()) { log('тривога: шифрування недоступне — токен лише до перезапуску'); return; }
      fs.writeFileSync(tokenFile(), safeStorage.encryptString(token));
    } catch (e) { log('тривога: не вдалося зберегти токен', e.message); }
  }

  async function request(tok, useCache) {
    const headers = { Authorization: 'Bearer ' + tok, 'User-Agent': 'Atoll/' + app.getVersion() };
    if (useCache && lastModified) headers['If-Modified-Since'] = lastModified;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await net.fetch(API, { headers, signal: ctl.signal, cache: 'no-store' });
      if (res.status === 304) return { notModified: true };
      if (res.status === 401) return { error: 'token' };
      if (res.status === 403) return { error: 'forbidden' };
      if (res.status === 429) return { error: 'limit' };
      if (!res.ok) return { error: 'http', message: 'HTTP ' + res.status };
      const j = await res.json();
      if (useCache) lastModified = res.headers.get('last-modified') || '';
      return { alerts: Array.isArray(j && j.alerts) ? j.alerts : [] };
    } catch (e) {
      return { error: 'net', message: e.name === 'AbortError' ? t('Час очікування вичерпано') : e.message };
    } finally { clearTimeout(tm); }
  }

  const ERR = {
    token: () => t('Токен не підходить — перевірте його або отримайте новий'),
    forbidden: () => t('Доступ заборонено: сервіс блокує запити з цієї мережі (VPN?)'),
    limit: () => t('Забагато запитів — спробую трохи пізніше'),
    net: m => t('Немає зв\'язку з alerts.in.ua') + (m ? ` (${m})` : ''),
    http: m => m || t('Помилка сервісу')
  };

  function payload() {
    const s = S();
    return {
      enabled: !!s.enabled && !!token && !!s.region,
      region: s.region, regionName: regionName(s.region),
      active: !!(cur && cur.active), partial: !!(cur && cur.partial),
      places: cur ? cur.places : [], startedAt: cur ? cur.startedAt : 0,
      stale: status.code === 'error',
      glow: s.glow !== false
    };
  }
  function info() {
    return { hasToken: !!token, encryption: safeStorage.isEncryptionAvailable(), status, regions: REGIONS.map(r => ({ id: r.id, name: t(r.name) })), state: payload() };
  }
  function broadcast() {
    send('alert:state', payload());
    sendSettingsWin('alert:info', info());
  }

  // порівнюємо новий стан зі старим: початок, відбій, зміна «частково → вся область»
  function apply(next, silent) {
    const prev = cur;
    cur = next;
    const s = S();
    const name = regionName(s.region);
    if (!silent && prev) {
      if (next.active && !prev.active) event('start', next, name);
      else if (!next.active && prev.active) event('end', prev, name);
      else if (next.active && prev.partial && !next.partial) event('start', next, name);   // поширилась на всю область
    } else if (silent && next.active) {
      log('тривога: триває з', new Date(next.startedAt).toLocaleTimeString(), '·', name, next.partial ? '(частково)' : '');
    }
    broadcast();
  }

  function event(type, st, name) {
    const s = S();
    const dur = type === 'end' ? Date.now() - (st.startedAt || Date.now()) : 0;
    const where = st.partial && st.places.length ? `${name}: ${st.places.join(', ')}` : name;
    log('тривога:', type === 'start' ? 'початок' : 'відбій', '·', where, dur ? '· тривала ' + fmtDur(dur) : '');
    send('alert:event', { type, regionName: name, partial: st.partial, places: st.places, startedAt: st.startedAt, durationMs: dur, sound: !!s.sound });
    addToHistory({
      key: `alert|${type}|${s.region}|${st.startedAt}`, id: 0, appKey: 'atoll.alert', aumid: '', kind: 'alert',
      app: t('Повітряна тривога'),
      title: type === 'start' ? (st.partial ? t('Тривога частково: {r}', { r: name }) : t('Повітряна тривога: {r}', { r: name })) : t('Відбій тривоги: {r}', { r: name }),
      body: type === 'start' ? (st.partial ? st.places.join(', ') : t('Пройдіть в укриття')) : t('Тривала {d}', { d: fmtDur(dur) }),
      time: Date.now(), read: false
    });
  }

  async function poll() {
    clearTimeout(timer);
    const s = S();
    if (!AVAILABLE) {
      status = { code: 'unavailable', error: '', checkedAt: 0 };
      cur = null;
      broadcast();
      return;
    }
    if (!s.enabled || !token || !s.region) {
      status = { code: !s.enabled ? 'off' : !token ? 'no-token' : 'no-region', error: '', checkedAt: 0 };
      cur = null;
      broadcast();
      return;
    }
    const r = await request(token, true);
    let next = POLL_MS;
    if (r.error) {
      failures++;
      status = { code: 'error', error: ERR[r.error](r.message), checkedAt: Date.now() };
      if (failures === 1 || failures % 10 === 0) log('тривога: помилка', r.error, r.message || '');
      if (r.error === 'token') { broadcast(); return; }       // далі не питаємо, доки не змінять токен
      if (r.error === 'limit' || failures >= 3) next = BACKOFF_MS;
      broadcast();
    } else {
      failures = 0;
      status = { code: 'ok', error: '', checkedAt: Date.now() };
      if (!r.notModified) lastAlerts = r.alerts;
      if (lastAlerts) {
        const first = cur === null;
        apply(evaluate(lastAlerts, s.region, s.partial !== false), first);
      } else broadcast();
    }
    timer = setTimeout(poll, next);
  }

  // після зміни налаштувань: нова область чи «частково» — новий відлік без сповіщень
  function restart() {
    clearTimeout(timer);
    cur = null;
    lastModified = '';
    lastAlerts = null;
    failures = 0;
    timer = setTimeout(poll, 300);
  }

  function clean(c) {
    if (!('alert' in c)) return;
    const a = { ...S(), ...(c.alert || {}) };
    c.alert = {
      enabled: !!a.enabled,
      region: REGIONS.some(r => r.id === String(a.region)) ? String(a.region) : '',
      partial: a.partial !== false,
      sound: !!a.sound,
      glow: a.glow !== false
    };
  }
  function after(c, prev) {
    if (!('alert' in c)) return;
    const n = c.alert;
    if (!prev || n.enabled !== prev.enabled || n.region !== prev.region || n.partial !== prev.partial) restart();
    else broadcast();
  }

  ipcMain.handle('alert:info', () => info());
  ipcMain.handle('alert:set-token', async (_e, raw) => {
    if (!AVAILABLE) return { ok: false, error: t('Карта тривог поки недоступна') };
    const tok = String(raw || '').trim();
    if (!/^[\w.\-:]{10,200}$/.test(tok)) return { ok: false, error: t('Схоже, це не токен — скопіюйте його повністю з листа') };
    const r = await request(tok, false);
    if (r.error) return { ok: false, error: ERR[r.error](r.message) };
    token = tok;
    saveToken();
    log('тривога: токен збережено');
    restart();
    return { ok: true };
  });
  ipcMain.handle('alert:clear-token', () => {
    token = '';
    saveToken();
    restart();
    return info();
  });

  return {
    ICON, payload, clean, after,
    load() { loadToken(); },
    start() { if (AVAILABLE) timer = setTimeout(poll, 3000); else poll(); },
    stop() { clearTimeout(timer); }
  };
}

module.exports = { create, evaluate, REGIONS, ICON, AVAILABLE };
