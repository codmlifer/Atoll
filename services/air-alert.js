'use strict';
// Повітряна тривога для вибраної області (дані alerts.in.ua через наш сервер — server/alerts).
// Ключ API зберігається лише на сервері: правила сервісу забороняють вшивати його в програму.
const { app, ipcMain, net } = require('electron');
const I18N = require('../src/i18n.js');
const t = I18N.t;

// Адреса потоку: https://atoll-alerts.<піддомен>.workers.dev/v1/stream (див. server/alerts/README.md).
// Порожня — розділ «Тривога» показується як недоступний.
const FEED_URL = 'https://atoll-alerts.codmlifer.workers.dev/v1/stream';
const feedUrl = () => (!app.isPackaged && process.env.ATOLL_ALERTS_URL) || FEED_URL;

const SILENCE_MS = 100000;    // сервер озивається щонайменше раз на 60–70 с; довша тиша — з'єднання мертве
const RETRY_MIN_MS = 3000;
const RETRY_MAX_MS = 60000;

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

const raionLabel = r => t('{r} район', { r: I18N.getLang() === 'en' ? r[1] : r[0] });
const regionName = id => { const r = REGIONS.find(x => x.id === String(id)); return r ? t(r.name) : ''; };

// місце: область або її район
function placeName(p) {
  const hit = p.raion && (RAIONS[p.region] || []).find(x => x[0] === p.raion);
  return hit ? raionLabel(hit) : regionName(p.region);
}
const placeKey = p => `${p.region}|${p.raion || ''}`;

function fmtDur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return t('{n} хв', { n: m });
  if (m >= 48 * 60) return t('{n} дн', { n: Math.floor(m / 1440) });
  return t('{h} год {m} хв', { h: Math.floor(m / 60), m: m % 60 });
}

// райони за областями (поділ 2020 року): { uid: [[українською, латинкою]] }.
// Тривога в усіх районах — це тривога в усій області.
const RAIONS = require('./ua-raions.json');
const MAX_EXTRA = 5;
const raionKey = title => String(title || '').replace(/ район$/, '').replace(/[’ʼ`]/g, "'");
const isRaion = (uid, name) => (RAIONS[uid] || []).some(r => r[0] === name);

// повітряні тривоги однієї області: { list, whole } — whole, якщо охоплено всю область
function inRegion(alerts, uid) {
  uid = String(uid);
  const list = (alerts || []).filter(a => a && a.alert_type === 'air_raid' &&
    (String(a.location_uid) === uid || String(a.location_oblast_uid) === uid));
  const raions = new Set(list.filter(a => a.location_type === 'raion').map(a => String(a.location_uid)));
  return { list, whole: list.some(a => String(a.location_uid) === uid) || raions.size >= (RAIONS[uid] ? RAIONS[uid].length : Infinity) };
}

const NONE = { active: false, partial: false, wide: false, yellow: false, places: [], startedAt: 0 };
/**
 * Які тривоги стосуються місця. alerts — список із сервера, place — { region, raion } (raion '' — уся область),
 * opts: partial — зважати на тривогу в частині місця, yellow — 'soft' | 'same' | 'off'.
 * → { active, partial, wide, yellow, places: [назви районів/громад], startedAt }
 * wide — охоплено хоча б один цілий район. У прифронтових громадах тривога триває місяцями,
 * тож районну від неї треба відрізняти: і для сповіщень, і для відліку часу.
 */
function evaluate(alerts, place, opts = {}) {
  const uid = String(place.region);
  if (opts.yellow === 'off') alerts = (alerts || []).filter(a => a && a.alert_level !== 'yellow');
  let { list, whole } = inRegion(alerts, uid);
  if (place.raion) {
    list = list.filter(a => {
      if (String(a.location_uid) === uid) return true;
      const name = raionKey(a.location_type === 'raion' ? a.location_title : a.location_raion);
      return name === place.raion || !isRaion(uid, name);       // невідома назва: краще зайве сповіщення, ніж пропущене
    });
    whole = list.some(a => a.location_type === 'raion' || String(a.location_uid) === uid);
  }
  if (!list.length || (!whole && opts.partial === false)) return NONE;
  const big = list.filter(a => a.location_type === 'raion' || a.location_type === 'oblast');
  const main = big.length ? big : list;
  const st = {
    active: true, partial: !whole, wide: big.length > 0, places: [],
    yellow: opts.yellow !== 'same' && main.every(a => a.alert_level === 'yellow'),
    startedAt: Math.min(...main.map(a => Date.parse(a.started_at) || Date.now()))
  };
  if (!whole) {
    // спершу райони, далі громади; місто дублює свою громаду
    const by = type => list.filter(a => a.location_type === type);
    const shown = [...by('raion'), ...by('hromada')];
    st.places = [...new Set((shown.length ? shown : list).map(a => a.location_title).filter(Boolean))].slice(0, 6);
  }
  return st;
}

// Що сталося між двома станами місця: 'start' | 'end' | ''
function transition(prev, next) {
  if (!prev.active) return next.active ? 'start' : '';
  if (!next.active || (prev.wide && !next.wide)) return 'end';                 // лишилися тільки громади — для решти це відбій
  if (prev.yellow && !next.yellow) return 'start';                             // загроза зросла
  return (next.wide && !prev.wide) || (prev.partial && !next.partial) ? 'start' : '';
}

// стан усіх областей для карти, без тривоги — немає ключа:
// { uid: { part, yellow, since, items: [{ type, name, raion, since, yellow }] } }
// Рівні як на alerts.in.ua: якщо в області є і червоний, і жовтий — область вважаємо червоною.
function overview(alerts) {
  const map = {};
  for (const { id } of REGIONS) {
    const { list, whole } = inRegion(alerts, id);
    if (!list.length) continue;
    const since = a => Date.parse(a.started_at) || Date.now();
    map[id] = {
      part: !whole, yellow: list.every(a => a.alert_level === 'yellow'), since: evaluate(alerts, { region: id }).startedAt,
      items: list.map(a => ({ type: a.location_type, name: a.location_title || '', raion: a.location_raion || '', since: since(a), yellow: a.alert_level === 'yellow' }))
    };
  }
  return map;
}

/**
 * ctx: { getSettings(), send(channel, data), sendSettingsWin(channel, data), addToHistory(entry), log(...a) }
 */
function create(ctx) {
  const { send, sendSettingsWin, addToHistory, log } = ctx;
  const S = () => ctx.getSettings().alert;

  let conn = null;                // { ctl, seenAt } — поточне з'єднання
  let retryTimer = null;
  let watchdog = null;
  let lastAlerts = null;          // останній список із сервера
  let cur = null;                 // Map: ключ місця → стан (див. evaluate); null до першої відповіді
  let status = { code: 'off', error: '' };
  let failures = 0;

  const wanted = () => !!(feedUrl() && S().enabled && S().region);

  // своє місце — перше, далі додаткові
  const places = () => {
    const s = S();
    return [{ region: s.region, raion: s.raion, sound: s.sound, main: true }, ...s.extra.map(e => ({ ...e, main: false }))];
  };
  const evalAll = () => new Map(places().map(p => [placeKey(p), evaluate(lastAlerts, p, S())]));

  const ERR = {
    limit: () => t('Забагато запитів — спробую трохи пізніше'),
    net: () => t('Немає зв\'язку з сервером тривог'),
    upstream: () => t('Немає зв\'язку з alerts.in.ua'),
    denied: () => t('Помилка сервісу')
  };

  function payload() {
    const s = S();
    const all = places().map(p => ({ key: placeKey(p), region: p.region, raion: p.raion || '', name: placeName(p), main: p.main, sound: !!p.sound, ...((cur && cur.get(placeKey(p))) || NONE) }));
    const me = all[0];
    return {
      enabled: wanted(), available: !!feedUrl(),
      map: lastAlerts && overview(lastAlerts),
      region: s.region, raion: s.raion, regionName: me.name,
      active: me.active, partial: me.partial, yellow: me.yellow, places: me.places, startedAt: me.startedAt,
      watch: s.region ? all : [], canAdd: s.extra.length < MAX_EXTRA,
      stale: status.code === 'error',
      glow: s.glow !== false
    };
  }
  function info() {
    return {
      available: !!feedUrl(), status, state: payload(),
      regions: REGIONS.map(r => ({ id: r.id, name: t(r.name), uk: r.name, raions: (RAIONS[r.id] || []).map(x => ({ id: x[0], name: raionLabel(x) })) }))
    };
  }
  function broadcast() {
    send('alert:state', payload());
    sendSettingsWin('alert:info', info());
  }

  // порівнюємо новий стан кожного місця зі старим
  function apply(silent) {
    const prev = cur;
    cur = evalAll();
    for (const p of places()) {
      const was = prev && prev.get(placeKey(p)), now = cur.get(placeKey(p));
      if (!silent && was) {
        const type = transition(was, now);
        if (type) event(type, type === 'start' ? now : was, p);
      } else if (now.active) {
        log('тривога: триває з', new Date(now.startedAt).toLocaleTimeString(), '·', placeName(p), now.partial ? '(частково)' : '');
      }
    }
    broadcast();
  }

  function event(type, st, p) {
    const start = type === 'start', name = placeName(p);
    const dur = start ? 0 : Date.now() - (st.startedAt || Date.now());
    // відбій, але десь поруч тривога ще є — чесно кажемо де
    const places = start ? st.places : evaluate(lastAlerts, p, { yellow: S().yellow }).places;
    const list = places.join(', ');
    log('тривога:', start ? (st.yellow ? 'жовтий рівень' : 'початок') : 'відбій', '·', name, start ? list : `· тривала ${fmtDur(dur)}${list ? ' · ще триває: ' + list : ''}`);
    send('alert:event', { type, key: placeKey(p), main: p.main, regionName: name, partial: st.partial, yellow: st.yellow, places, startedAt: st.startedAt, durationMs: dur, sound: !!p.sound });
    addToHistory({
      key: `alert|${type}|${placeKey(p)}|${st.startedAt}|${st.yellow ? 'y' : 'r'}${st.wide ? 'w' : ''}${st.partial ? 'p' : ''}`, id: 0, appKey: 'atoll.alert', aumid: '', kind: 'alert',
      app: t('Повітряна тривога'),
      title: !start ? t('Відбій тривоги: {r}', { r: name })
        : st.yellow ? t('Жовтий рівень: {r}', { r: name })
        : st.partial ? t('Тривога частково: {r}', { r: name }) : t('Повітряна тривога: {r}', { r: name }),
      body: start ? list || (st.yellow ? t('Попередня загроза, стежте за оголошеннями') : t('Пройдіть в укриття'))
        : t('Тривала {d}', { d: fmtDur(dur) }) + (list ? ' · ' + t('Ще триває: {p}', { p: list }) : ''),
      time: Date.now(), read: false
    });
  }

  function setStatus(code, error = '') {
    if (status.code === code && status.error === error) return;
    status = { code, error };
    broadcast();
  }

  function onMessage(event, data) {
    if (event === 'state' && Array.isArray(data.alerts)) {
      lastAlerts = data.alerts;
      status = { code: 'ok', error: '' };
      apply(cur === null);
    } else if (event === 'ok') {
      if (cur) setStatus('ok');
    } else if (event === 'down') {
      setStatus('error', (ERR[data.error] || ERR.upstream)());
    }
  }

  // Server-Sent Events: повідомлення розділені порожнім рядком, рядки з «:» — лише ознака життя
  async function connect() {
    clearTimeout(retryTimer);
    const me = conn = { ctl: new AbortController(), seenAt: Date.now() };
    let reason = '';
    try {
      const res = await net.fetch(feedUrl(), { signal: me.ctl.signal, cache: 'no-store', headers: { Accept: 'text/event-stream' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (conn !== me) return;
        if (done) break;
        me.seenAt = Date.now();
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const lines = buf.slice(0, i).split('\n');
          buf = buf.slice(i + 2);
          const field = n => { const l = lines.find(x => x.startsWith(n + ': ')); return l ? l.slice(n.length + 2) : ''; };
          const event = field('event');
          if (!event) continue;
          onMessage(event, JSON.parse(field('data') || '{}'));
          failures = 0;
        }
      }
      reason = 'сервер закрив з\'єднання';
    } catch (e) { reason = e.message; }
    if (conn !== me) return;                 // вимкнули або вже перепідключаємося
    conn = null;
    me.ctl.abort();
    failures++;
    if (failures === 1 || failures % 10 === 0) log('тривога: з\'єднання втрачено', reason);
    if (failures >= 2) setStatus('error', ERR.net());    // один обрив — звична річ, не лякаємо
    // випадковий розкид, щоб після перезапуску сервера всі не прийшли одночасно
    const wait = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (failures - 1)) * (0.5 + Math.random() / 2);
    retryTimer = setTimeout(connect, wait);
  }

  function disconnect() {
    clearTimeout(retryTimer);
    const c = conn;
    conn = null;
    if (c) c.ctl.abort();
  }

  // нове місце чи інші правила — новий відлік без сповіщень
  function restart() {
    cur = null;
    if (!wanted()) {
      disconnect();
      lastAlerts = null;
      status = { code: !feedUrl() ? 'unavailable' : !S().enabled ? 'off' : 'no-region', error: '' };
      broadcast();
      return;
    }
    if (conn && lastAlerts) {                // список уже є — лише перерахувати для нової області
      apply(true);
      return;
    }
    disconnect();
    failures = 0;
    status = { code: 'connecting', error: '' };
    broadcast();
    connect();
  }

  // обірване з'єднання може «висіти» (сон, зміна мережі) — перепідключаємося
  function checkAlive() {
    if (!conn || Date.now() - conn.seenAt < SILENCE_MS) return;
    log('тривога: сервер мовчить — перепідключаюся');
    disconnect();
    setStatus('error', ERR.net());
    connect();
  }

  function clean(c) {
    if (!('alert' in c)) return;
    const a = { ...S(), ...(c.alert || {}) };
    const place = p => {
      const region = REGIONS.some(r => r.id === String(p.region)) ? String(p.region) : '';
      return { region, raion: isRaion(region, p.raion) ? p.raion : '' };
    };
    const me = place(a);
    const seen = new Set([placeKey(me)]);
    c.alert = {
      enabled: !!a.enabled,
      ...me,
      partial: a.partial !== false,
      yellow: ['soft', 'same', 'off'].includes(a.yellow) ? a.yellow : 'soft',
      extra: (Array.isArray(a.extra) ? a.extra : []).filter(Boolean).map(e => ({ ...place(e), sound: !!e.sound }))
        .filter(e => e.region && !seen.has(placeKey(e)) && seen.add(placeKey(e))).slice(0, MAX_EXTRA),
      sound: !!a.sound,
      glow: a.glow !== false
    };
  }
  function after(c, prev) {
    if (!('alert' in c)) return;
    const rules = a => JSON.stringify([a.enabled, a.partial, a.yellow, placeKey(a), (a.extra || []).map(placeKey)]);
    if (!prev || rules(c.alert) !== rules(prev)) restart();
    else broadcast();
  }

  ipcMain.handle('alert:info', () => info());
  return {
    ICON, payload, clean, after,
    start() {
      watchdog = setInterval(checkAlive, 10000);
      restart();
    },
    stop() { clearInterval(watchdog); disconnect(); }
  };
}

module.exports = { create, evaluate, transition, overview, REGIONS, ICON };
