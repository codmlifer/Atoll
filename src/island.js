'use strict';
const I18N = window.ATOLL_I18N;
const t = I18N.t;
I18N.translateDom(document.body);
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const island = $('#island');

// ───────── Режими: compact / toast / expanded ─────────
let hovered = false;
let toast = null;
let toastTimer = null;
let enterTimer = null;
let leaveTimer = null;

let tab = 'home';             // вкладка розгорнутого вигляду: home | notifs | apps | cal
// тости, які не розгортаються при наведенні й не перебиваються іншими (мають свої кнопки)
const STICKY = ['update', 'event', 'dldone', 'shot', 'alarm'];
let compactW = 250;

// ширина згорнутого острівця росте, коли з'являються лічильники й події
function measureCompact() {
  const l = $('.c-left'), r = $('.c-right');
  const need = Math.ceil(l.scrollWidth + r.scrollWidth + 26 + 16);
  return Math.max(250, Math.min(470, need));
}

function currentSize(mode) {
  if (mode === 'call') return { w: 440, h: 84 };
  if (mode === 'expanded') {
    if (['notifs', 'cal', 'lyrics', 'widgets', 'clip', 'map'].includes(tab)) return { w: 500, h: 400 };
    if (tab === 'apps') return { w: 500, h: appsHeight() };
    return { w: 500, h: 190 };
  }
  if (mode === 'toast') {
    if (toast === 'update' || toast === 'event' || toast === 'dldone' || toast === 'shot' || toast === 'alarm') return { w: 470, h: 80 };
    if (toast === 'notif' || toast === 'dl' || toast === 'bt') return { w: 410, h: 80 };
    return { w: 340, h: 54 };
  }
  return { w: compactW, h: 38 };
}

// поки острівець згорнутий, годинник і смужка пісні не оновлюються — наздоганяємо без анімації
function showExpanded() {
  const fill = $('.fill');
  fill.style.transition = 'none';
  tickClock();
  tickProgress();
  void fill.offsetWidth;
  fill.style.transition = '';
}

function isRinging() {
  return !!(typeof call !== 'undefined' && call && call.status === 'ringing' && call.direction === 'in');
}

function setMode() {
  if (flushAlarm()) return;       // відкладена тривога: showToast сам викличе setMode
  const ringing = isRinging();
  const mode = ringing ? 'call' : hovered ? 'expanded' : (toast ? 'toast' : 'compact');
  const wasExpanded = island.classList.contains('expanded');
  island.classList.remove('compact', 'toast', 'expanded', 'call');
  island.classList.add(mode);
  if (mode === 'expanded' && !wasExpanded) showExpanded();
  compactW = measureCompact();
  island.style.setProperty('--cw', compactW + 'px');
  island.classList.toggle('tab-notifs', tab === 'notifs');
  island.classList.toggle('tab-cal', tab === 'cal');
  island.classList.toggle('tab-apps', tab === 'apps');
  island.classList.toggle('tab-lyrics', tab === 'lyrics');
  island.classList.toggle('tab-widgets', tab === 'widgets');
  island.classList.toggle('tab-clip', tab === 'clip');
  island.classList.toggle('tab-map', tab === 'map');
  if (tab === 'apps') island.style.setProperty('--apps-h', appsHeight() + 'px');
  island.dataset.toast = toast || '';
  myland.setRect(currentSize(mode));   // головний процес перевіряє курсор у межах цього прямокутника
}

function showToast(kind, ms) {
  toast = kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast = null;
    if (!hovered && notifQueue.length) showNextNotif();
    else setMode();
  }, ms);
  setMode();
}

// вміст згорнутого вигляду змінився — перераховуємо ширину
let compactRaf = 0;
function refreshCompact() {
  if (compactRaf) return;
  compactRaf = requestAnimationFrame(() => {
    compactRaf = 0;
    if (measureCompact() !== compactW) setMode();
  });
}
function canToast() {
  return !hovered && toast !== 'notif' && !STICKY.includes(toast) && !(typeof call !== 'undefined' && call);
}
function closeSticky() {
  clearTimeout(toastTimer);
  toast = null;
  if (!hovered && notifQueue.length) showNextNotif(); else setMode();
}

function setTab(which) {
  if (tab === 'cal' && which !== 'cal') closeRemForm();
  tab = which;
  if (which === 'cal') renderCal();
  if (which === 'lyrics') { lyrIdx = -2; renderLyrics(); updateLyricLine(true); }
  if (which === 'widgets') renderWidgets();
  if (which === 'clip') renderClip();
  if (which === 'map') { mapSel = ''; renderMap(); }
  if (which === 'notifs') {
    renderNotifList();
    renderDlSection();
    setTimeout(() => { if (tab === 'notifs' && hovered) myland.notifReadAll(); }, 1200);
  }
  setMode();
}

// «Пульс» вводу: головний процес перевіряє, що події миші справді доходять до вікна
let lastInputPing = 0;
function inputPing() {
  const now = Date.now();
  if (now - lastInputPing < 250) return;
  lastInputPing = now;
  myland.input();
}
window.addEventListener('pointermove', inputPing, { passive: true });
window.addEventListener('pointerdown', inputPing, { passive: true });

// Наведення визначає головний процес за позицією курсора (надійно і після сну екрана)
let pointerInside = false;
// тонкі налаштування (надсилає головний процес)
const tuning = { hoverDelay: 80, collapseDelay: 350, animSpeed: 100 };
myland.on('state:tuning', tn => {
  Object.assign(tuning, tn);
  // швидкість анімацій: 200% → удвічі коротші переходи
  island.style.setProperty('--anim', String(100 / (tuning.animSpeed || 100)));
});
myland.on('island:hover', inside => {
  pointerInside = inside;
  if (!inside && (composeKey || remFormOpen)) return;   // набираємо текст — не згортаємось
  // тости з кнопками (оновлення, подія, завантаження) не розгортаємо при наведенні
  if (STICKY.includes(toast) && !hovered) {
    clearTimeout(toastTimer);
    if (!inside) toastTimer = setTimeout(closeSticky, toast === 'event' ? 20000 : 5000);
    return;
  }
  if (inside) {
    clearTimeout(leaveTimer);
    enterTimer = setTimeout(() => {
      if (hovered) return;
      hovered = true;
      // навели на сповіщення — одразу відкриваємо історію, де його видно повністю
      if (toast === 'notif') {
        clearTimeout(toastTimer);
        toast = null;
        notifQueue.length = 0;
        setTab('notifs');
      } else setMode();
    }, tuning.hoverDelay);
  } else {
    clearTimeout(enterTimer);
    leaveTimer = setTimeout(() => {
      hovered = false;
      tab = 'home';
      island.classList.remove('vol-open');
      if (notifQueue.length) showNextNotif(); else setMode();
    }, tuning.collapseDelay);
  }
});
island.addEventListener('contextmenu', e => { e.preventDefault(); myland.openSettings(); });

$$('[data-cmd]').forEach(b => b.addEventListener('click', e => {
  e.stopPropagation();
  const cmd = b.dataset.cmd;
  if (cmd === 'toggle' && media.ok) {           // миттєвий відгук, далі підтягнеться реальний стан
    media.playing = !media.playing;
    island.classList.toggle('is-playing', media.playing);
  }
  myland.mediaCmd(cmd);
}));
$('#gear').addEventListener('click', e => { e.stopPropagation(); myland.openSettings(); });
$('#bellBtn').addEventListener('click', e => { e.stopPropagation(); setTab('notifs'); });
$('#appsBtn').addEventListener('click', e => { e.stopPropagation(); setTab('apps'); });
$('#calBtn').addEventListener('click', e => { e.stopPropagation(); setTab('cal'); });
$('#eNext').addEventListener('click', e => { e.stopPropagation(); setTab('cal'); });
$('#calBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });
$('#nGroup').addEventListener('click', e => {
  e.stopPropagation();
  const cur = !!(notifState.settings && notifState.settings.groupByApp);
  myland.setSettings({ notifications: { groupByApp: !cur } });
});
$('#aBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });
$('#aEdit').addEventListener('click', e => { e.stopPropagation(); myland.openSettings('launch'); });
$('#nTgOpen').addEventListener('click', e => { e.stopPropagation(); myland.tgOpen('settings'); });
$('#nTgHide').addEventListener('click', e => {
  e.stopPropagation();
  myland.setSettings({ notifications: { tgHintDismissed: true } });
});
$('#nBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });
$('#nClear').addEventListener('click', e => {
  e.stopPropagation();
  const b = e.currentTarget;
  if (b.dataset.confirm !== '1') {            // друге натискання — підтвердження
    b.dataset.confirm = '1';
    b.textContent = t('Точно очистити?');
    setTimeout(() => { b.dataset.confirm = ''; b.textContent = t('Очистити все'); }, 2500);
    return;
  }
  b.dataset.confirm = '';
  b.textContent = t('Очистити все');
  myland.notifClear();
});

// ───────── Годинник ─────────
const dateFmt = new Intl.DateTimeFormat(I18N.locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const weekdayFmt = new Intl.DateTimeFormat(I18N.locale(), { weekday: 'long' });
// «Середа, 23 грудня»: разом із числом Intl дає українською знахідний відмінок («середу»), тож день беремо окремо
function fullDate(d) {
  const s = dateFmt.formatToParts(d).map(p => (p.type === 'weekday' ? weekdayFmt.format(d) : p.value)).join('');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const pad = n => String(n).padStart(2, '0');

// однаковий текст не переписуємо: кожен запис — зайве перемальовування вікна
const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };

function tickClock() {
  const d = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  setText($('.c-time'), hm);
  if (!island.classList.contains('expanded')) return;   // решту видно лише в розгорнутому
  $('.e-time').firstChild.nodeValue = hm;
  $('.e-sec').textContent = ':' + pad(d.getSeconds());
  setText($('.e-date'), fullDate(d));
}
tickClock();
setInterval(tickClock, 1000);

// ───────── Мова ─────────
const LANG_LABEL = { UK: 'UA' };
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

myland.on('state:lang', l => {
  const code = LANG_LABEL[l.code] || l.code;
  const name = cap(String(l.name || '').replace(/\s*\(.*\)\s*$/, ''));
  $$('.lang-badge').forEach(b => {
    b.textContent = code;
    if (l.changed) { b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse'); }
  });
  $('.t-code').textContent = code;
  $('.t-name').textContent = name;
  if (l.changed && canToast()) showToast('lang', 1500);
  refreshCompact();
});

// ───────── Медіа ─────────
let media = { ok: false };
let lastTrackKey;

const APP_NAMES = {
  spotify: 'Spotify', chrome: 'Google Chrome', msedge: 'Microsoft Edge', firefox: 'Firefox',
  opera: 'Opera', brave: 'Brave', telegram: 'Telegram', vlc: 'VLC', aimp: 'AIMP',
  foobar2000: 'foobar2000', zunemusic: t('Медіапрогравач'), microsoft: t('Медіапрогравач'),
  applemusic: 'Apple Music', yandexmusic: t('Яндекс Музика'), deezer: 'Deezer', tidal: 'TIDAL'
};
function prettyApp(id) {
  if (!id) return '';
  let s = id.includes('!') ? id.split('!').pop() : id;
  s = s.replace(/\.exe$/i, '').split(/[\\/]/).pop();
  const low = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const k of Object.keys(APP_NAMES)) if (low.includes(k)) return APP_NAMES[k];
  return s;
}
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
function setImg(img, src) {
  if (src) { if (img.getAttribute('src') !== src) img.src = src; }
  else img.removeAttribute('src');
}

myland.on('state:media', m => {
  media = m || { ok: false };
  const has = media.ok && (media.title || media.artist);
  const playing = !!(has && media.playing);
  island.classList.toggle('is-playing', playing);
  if (typeof eqViz !== 'undefined') eqViz.sync();

  // компактний: під час відтворення — обкладинка + еквалайзер, інакше погода
  const inCallNow = typeof call !== 'undefined' && call && (call.status === 'active' || call.status === 'outgoing');
  $('.c-media').classList.toggle('hidden', !playing || !!inCallNow);
  $('.c-weather').classList.toggle('hidden', playing || !!inCallNow);
  $('.c-cover').classList.toggle('hidden', !media.cover);
  setImg($('.c-cover'), media.cover);

  // розгорнутий
  $('.e-title').textContent = has ? (media.title || t('Без назви')) : t('Нічого не грає');
  $('.e-artist').textContent = has ? (media.artist || media.album || '') : t('Увімкніть музику в будь-якому плеєрі');
  $('.e-appname').textContent = has ? prettyApp(media.app) : '';
  $('.e-cover-wrap').classList.toggle('has-cover', !!(has && media.cover));
  setImg($('.e-cover'), has ? media.cover : null);

  // сповіщення
  $('.t-title').textContent = media.title || '';
  $('.t-artist').textContent = media.artist || '';
  setImg($('.t-cover'), media.cover);

  const key = has ? `${media.title}|${media.artist}` : '';
  if (lastTrackKey !== undefined && key && key !== lastTrackKey && playing && canToast() && toast !== 'lang') {
    showToast('track', 3000);
  }
  lastTrackKey = key;
  tickProgress();
  updatePalette();
  renderVolume();
  refreshCompact();
});

function tickProgress() {
  const wrap = $('.e-progress');
  const has = media.ok && media.duration > 0;
  wrap.classList.toggle('hidden-bar', !has);
  if (!has || !island.classList.contains('expanded')) return;   // приховану смужку не рухаємо
  // LastUpdatedTime деяких плеєрів недостовірний — тоді рахуємо від моменту отримання
  const now = Date.now();
  const base = (media.updated > 1e12 && Math.abs(now - media.updated) < 6 * 3600e3) ? media.updated : media.receivedAt;
  let pos = media.position + (media.playing ? (now - base) / 1000 : 0);
  pos = Math.min(Math.max(pos, 0), media.duration);
  $('.e-pos').textContent = fmtTime(pos);
  $('.e-dur').textContent = fmtTime(media.duration);
  $('.fill').style.width = (pos / media.duration * 100).toFixed(2) + '%';
}
setInterval(tickProgress, 500);

// ───────── Погода ─────────
function wmo(code, isDay) {
  const c = Number(code);
  if (c === 0) return [isDay ? '☀️' : '🌙', t('Ясно')];
  if (c === 1) return [isDay ? '🌤️' : '🌙', t('Переважно ясно')];
  if (c === 2) return ['⛅', t('Мінлива хмарність')];
  if (c === 3) return ['☁️', t('Хмарно')];
  if (c === 45 || c === 48) return ['🌫️', t('Туман')];
  if (c >= 51 && c <= 57) return ['🌦️', t('Мряка')];
  if (c >= 61 && c <= 65) return ['🌧️', t('Дощ')];
  if (c === 66 || c === 67) return ['🌧️', t('Крижаний дощ')];
  if (c >= 71 && c <= 77) return ['❄️', t('Сніг')];
  if (c >= 80 && c <= 82) return ['🌧️', t('Злива')];
  if (c === 85 || c === 86) return ['🌨️', t('Снігопад')];
  if (c >= 95) return ['⛈️', t('Гроза')];
  return ['🌡️', ''];
}
const deg = v => (v === undefined || v === null || isNaN(v)) ? '--°' : `${Math.round(v)}°`;

myland.on('state:weather', w => {
  // погоду вимкнено в налаштуваннях
  island.classList.toggle('no-weather', !!(w && w.off));
  if (w && w.off) { refreshCompact(); return; }
  if (!w || !w.ok) {
    $('.c-wicon').textContent = '🌡️';
    $('.c-temp').textContent = '--°';
    $('.e-wicon').textContent = '🌡️';
    $('.e-temp').textContent = '--°';
    $('.e-wdesc').textContent = t('Немає даних');
    $('.e-wmore').textContent = w && w.city ? w.city : '';
    refreshCompact();
    return;
  }
  const [icon, desc] = wmo(w.code, w.isDay);
  $('.c-wicon').textContent = icon;
  $('.c-temp').textContent = deg(w.temp);
  $('.e-wicon').textContent = icon;
  $('.e-temp').textContent = deg(w.temp);
  $('.e-wdesc').textContent = t('{desc} · відчув. {feels}', { desc, feels: deg(w.feels) });
  $('.e-wmore').innerHTML = '';
  const lines = [
    w.city,
    `↑${deg(w.max)}  ↓${deg(w.min)}`,
    t('💨 {wind} м/с · 💧 {hum}%', { wind: Math.round(w.wind ?? 0), hum: Math.round(w.humidity ?? 0) })
  ];
  lines.forEach(t => { const d = document.createElement('div'); d.textContent = t; $('.e-wmore').appendChild(d); });
  refreshCompact();
});

// ───────── Теми ─────────
const { THEMES } = window.MYLAND_THEMES;
let themeCfg = { theme: 'classic', accent: null, opacity: 100, musicStyle: 'full' };
let currentTheme = THEMES[0];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const beatMs = { eq: 1000, pulse: 1800 };   // темп під настрій музики
// плавне 0 → 1 → 0 за один оберт фази
const wave = x => { const p = x % 1, u = p < .5 ? p * 2 : 2 - p * 2; return u * u * (3 - 2 * u); };
const setVar = (k, v) => island.style.setProperty(k, String(v));
const hsl = (h, s, l, a = 1) =>
  `hsla(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%, ${a})`;

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > .5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

myland.on('state:theme', cfg => {
  themeCfg = { ...themeCfg, ...cfg };
  currentTheme = THEMES.find(t => t.id === themeCfg.theme) || THEMES[0];
  const t = currentTheme;
  setVar('--bg', t.bg);
  setVar('--fg', t.fg);
  setVar('--dim', t.dim);
  setVar('--faint', t.faint);
  setVar('--border', t.border);
  setVar('--opacity', clamp((themeCfg.opacity || 100) / 100, .3, 1));
  island.classList.toggle('neon', !!t.neon);
  island.classList.toggle('light', !!t.light);
  applyMusicStyle();
});

// ───────── Стиль під музику ─────────
// 1) кольори — з обкладинки треку;
// 2) ритм і настрій — за жанром (якщо плеєр його передає) або за «енергією» кольорів обкладинки.
let palette = null;
let paletteSrc;

function extractPalette(src) {
  return new Promise(resolve => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const S = 32;
        const c = document.createElement('canvas');
        c.width = c.height = S;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, S, S);
        const d = ctx.getImageData(0, 0, S, S).data;
        const buckets = new Map();
        let n = 0, sSum = 0, lSum = 0, l2Sum = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 128) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const [, s, l] = rgbToHsl(r, g, b);
          n++;
          if (l > .08 && l < .95) sSum += s;
          lSum += l; l2Sum += l * l;
          const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          let bk = buckets.get(key);
          if (!bk) { bk = { n: 0, r: 0, g: 0, b: 0 }; buckets.set(key, bk); }
          bk.n++; bk.r += r; bk.g += g; bk.b += b;
        }
        if (!n) return resolve(null);

        let dom = null, vib = null, domScore = -1, vibScore = -1;
        for (const bk of buckets.values()) {
          bk.hsl = rgbToHsl(bk.r / bk.n, bk.g / bk.n, bk.b / bk.n);
          const [, s, l] = bk.hsl;
          if (bk.n > domScore) { domScore = bk.n; dom = bk; }
          const lw = (l > .15 && l < .88) ? 1 : .15;
          const score = bk.n * Math.pow(.15 + s, 2) * lw;
          if (score > vibScore) { vibScore = score; vib = bk; }
        }
        const avgS = sSum / n, avgL = lSum / n;
        const std = Math.sqrt(Math.max(0, l2Sum / n - avgL * avgL));
        resolve({
          dominant: dom.hsl,
          vibrant: vib.hsl,
          usable: vib.hsl[1] > .12,                  // чорно-біла обкладинка — лишаємо акцент теми
          energy: clamp(avgS * .7 + Math.min(std * 2, 1) * .3, 0, 1)
        });
      } catch { resolve(null); }
    };
    img.src = src;
  });
}

function updatePalette() {
  const src = media.ok ? media.cover : null;
  if (src === paletteSrc) { applyMusicStyle(); return; }
  paletteSrc = src;
  if (!src) { palette = null; applyMusicStyle(); return; }
  extractPalette(src).then(p => {
    if (paletteSrc !== src) return;
    palette = p;
    applyMusicStyle();
  });
}

const MOODS = {
  electronic: { name: t('Електроніка'), eq: '.45s', pulse: '.47s', glow: 1 },
  rock:       { name: t('Рок'),         eq: '.5s',  pulse: '.6s',  glow: .85 },
  hiphop:     { name: t('Хіп-хоп'),     eq: '.7s',  pulse: '.67s', glow: .7 },
  pop:        { name: t('Поп'),         eq: '.8s',  pulse: '1.2s', glow: .6 },
  calm:       { name: t('Спокійна'),    eq: '1.6s', pulse: '3.2s', glow: .45 },
  energetic:  { name: t('Енергійна'),   eq: '.6s',  pulse: '.9s',  glow: .75 },
  neutral:    { name: '',            eq: '1s',   pulse: '1.8s', glow: .5 }
};
const GENRE_MOODS = [
  [/electr|edm|techno|house|trance|dance|dubstep|drum ?(&|and|n) ?bass|dnb|synth|електрон/i, 'electronic'],
  [/metal|rock|punk|grunge|hardcore|рок|метал|панк/i, 'rock'],
  [/hip.?hop|rap|trap|drill|r&b|rnb|реп|хіп/i, 'hiphop'],
  [/classical|ambient|piano|jazz|lo.?fi|chill|acoustic|folk|soundtrack|score|new age|blues|класи|джаз|ембієнт|фолк/i, 'calm'],
  [/pop|indie|поп|інді/i, 'pop']
];

function detectMood() {
  const g = media.genres || '';
  for (const [re, id] of GENRE_MOODS) {
    if (re.test(g)) return { ...MOODS[id], label: g.split(',')[0].trim() || MOODS[id].name };
  }
  if (palette) {
    if (palette.energy > .55) return { ...MOODS.energetic, label: MOODS.energetic.name };
    if (palette.energy < .28) return { ...MOODS.calm, label: MOODS.calm.name };
  }
  return { ...MOODS.neutral, label: '' };
}

function applyMusicStyle() {
  const mode = themeCfg.musicStyle;
  const hasMedia = media.ok && (media.title || media.artist);
  const accentBase = themeCfg.accent || currentTheme.accent;
  const useColors = mode !== 'off' && hasMedia && palette && palette.usable;
  island.classList.toggle('styled', !!useColors);

  if (useColors) {
    const light = !!currentTheme.light;
    const [vh, vs, vl] = palette.vibrant;
    const [dh, ds] = palette.dominant;
    setVar('--accent', light
      ? hsl(vh, clamp(vs, .45, .9), clamp(vl, .36, .46))
      : hsl(vh, clamp(vs, .45, .95), clamp(vl, .58, .7)));
    setVar('--m1', light ? hsl(dh, clamp(ds, .2, .6), .86, .9) : hsl(dh, clamp(ds, .25, .7), .22, .9));
    setVar('--m2', light ? hsl(vh, clamp(vs, .3, .7), .9, .8)  : hsl(vh, clamp(vs, .3, .8), .2, .85));
    setVar('--glow-c', hsl(vh, clamp(vs, .5, 1), .6, .55));
  } else {
    setVar('--accent', accentBase);
    setVar('--m1', 'transparent');
    setVar('--m2', 'transparent');
    const rgb = hexToRgb(accentBase);
    setVar('--glow-c', rgb ? `rgba(${rgb.join(',')}, .45)` : 'transparent');
  }

  const mood = (mode === 'full' && hasMedia) ? detectMood() : null;
  island.classList.toggle('beat', !!mood);
  beatMs.eq = mood ? parseFloat(mood.eq) * 1000 : 1000;
  beatMs.pulse = mood ? parseFloat(mood.pulse) * 1000 : 1800;
  setVar('--glow', mood ? mood.glow : 0);

  const chip = $('.mood-chip');
  chip.textContent = mood && mood.label ? mood.label : '';
  chip.classList.toggle('hidden', !(mood && mood.label));
}

// ───────── Сповіщення ─────────
const notifQueue = [];
let notifState = { items: [], icons: {}, access: 'Unknown', unread: 0, settings: { duration: 6 } };
let currentToastNotif = null;

const timeFmt = new Intl.DateTimeFormat(I18N.locale(), { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(I18N.locale(), { day: 'numeric', month: 'long' });

function relTime(ts) {
  const diff = (Date.now() - ts) / 1000;
  if (diff < 45) return t('щойно');
  if (diff < 3600) return t('{n} хв тому', { n: Math.round(diff / 60) });
  return timeFmt.format(new Date(ts));     // дату показує заголовок групи
}
function dayLabel(ts) {
  const d = new Date(ts), now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return t('Сьогодні');
  if (d.toDateString() === y.toDateString()) return t('Вчора');
  return dayFmt.format(d);
}

const TG_PLANE = '<svg class="tg-plane" viewBox="0 0 24 24" fill="#fff"><path d="M21.4 4.2 2.9 11.3c-1.3.5-1.2 1.2-.2 1.5l4.7 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.5zM9.9 14.4l-.4 4 -1.5-4.9 9.9-6.2c.5-.3.9-.1.5.2z"/></svg>';

// Кольори аватарок без фото — як у Telegram
const TG_COLORS = ['#e17076', '#faa774', '#a695e7', '#7bc862', '#6ec9cb', '#65aadd', '#ee7aae'];
function initials(name) {
  const w = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  return ((w[0] || '?').charAt(0) + (w[1] ? w[1].charAt(0) : '')).toUpperCase();
}
function hashColor(key) {
  let h = 0;
  for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return TG_COLORS[Math.abs(h) % TG_COLORS.length];
}

function fillIcon(box, icon, appName, isTg, n) {
  const img = box.querySelector('img');
  const letter = box.querySelector('span');
  const api = n && n.tgApi;
  box.classList.toggle('round', !!api);
  letter.textContent = api ? initials(n.title) : (appName || '?').trim().charAt(0).toUpperCase();
  box.style.background = api && !icon ? hashColor(n.iconKey || n.title) : '';
  letter.style.color = api ? '#fff' : '';
  if (!box.querySelector('.tg-plane')) box.insertAdjacentHTML('beforeend', TG_PLANE);
  box.classList.toggle('tg-fallback', !icon && !!isTg && !api);
  if (icon) { setImg(img, icon); box.classList.add('has-img'); }
  else { img.removeAttribute('src'); box.classList.remove('has-img'); }
}

function showNextNotif() {
  const n = notifQueue.shift();
  if (!n) { setMode(); return; }
  currentToastNotif = n;
  fillIcon($('.tn-icon'), n.icon, n.app, n.tg, n);
  $('.tn-app').textContent = n.app;
  $('.tn-time').textContent = t('щойно');
  renderToastTitle(n);
  $('#tNotif').classList.toggle('tg', !!n.tg);
  const more = $('.tn-more');
  more.textContent = `+${notifQueue.length}`;
  more.classList.toggle('hidden', notifQueue.length === 0);
  const sec = (notifState.settings && notifState.settings.duration) || 6;
  showToast('notif', sec * 1000);
}

function renderToastTitle(n) {
  $('.tn-title').textContent = n.count > 1 ? t('{title} · {n} нових', { title: n.title || n.app, n: n.count }) : (n.title || n.app);
  $('.tn-body').textContent = n.body || '';
}

myland.on('notif:new', n => {
  if (hovered) return;                       // острівець уже розгорнутий — сповіщення є в історії

  // Telegram: кілька повідомлень з одного чату — один тост із лічильником
  const group = n.tg && notifState.settings && notifState.settings.tgGroup !== false;
  if (group) {
    const same = q => q && q.tg && q.appKey === n.appKey && q.title === n.title;
    if (toast === 'notif' && same(currentToastNotif)) {
      currentToastNotif.count = (currentToastNotif.count || 1) + 1;
      currentToastNotif.body = n.body;
      currentToastNotif.key = n.key;
      renderToastTitle(currentToastNotif);
      showToast('notif', ((notifState.settings && notifState.settings.duration) || 6) * 1000);
      return;
    }
    const queued = notifQueue.find(same);
    if (queued) {
      queued.count = (queued.count || 1) + 1;
      queued.body = n.body;
      queued.key = n.key;
      return;
    }
  }

  notifQueue.push(n);
  if (notifQueue.length > 20) notifQueue.shift();
  if (toast !== 'notif' && !STICKY.includes(toast) && !(typeof call !== 'undefined' && call)) showNextNotif();
  else {
    const more = $('.tn-more');
    more.textContent = `+${notifQueue.length}`;
    more.classList.remove('hidden');
  }
});

// значок програми прийшов пізніше за сповіщення — підставляємо
myland.on('notif:icon', ({ appKey, icon }) => {
  const match = q => q && ((q.iconKey || q.appKey) === appKey);
  notifQueue.forEach(q => { if (match(q)) q.icon = icon; });
  if (match(currentToastNotif)) {
    currentToastNotif.icon = icon;
    if (toast === 'notif') fillIcon($('.tn-icon'), icon, currentToastNotif.app, currentToastNotif.tg, currentToastNotif);
  }
});

// клік по тосту (якщо встигли клікнути до розгортання) — відкрити програму
$('#tNotif').addEventListener('click', e => {
  e.stopPropagation();
  if (currentToastNotif) myland.notifOpen(currentToastNotif.key);
});

myland.on('notif:history', p => {
  notifState = p;
  const unread = p.unread || 0;
  const s = p.settings || {};
  $('.c-bell-n').textContent = unread > 99 ? '99+' : unread;
  $('.c-bell').classList.toggle('hidden', unread === 0 || s.compactCounter === false);
  renderUnreadApps();
  $('.bell-n').textContent = unread > 99 ? '99+' : unread;
  $('.bell-n').classList.toggle('hidden', unread === 0);
  $('#nGroup').classList.toggle('on', !!s.groupByApp);
  if (tab === 'notifs') renderNotifList();
  refreshCompact();
});

// значки програм з непрочитаними — до трьох, найсвіжіші першими
function renderUnreadApps() {
  const box = $('.c-bell-apps');
  const { items = [], icons = {} } = notifState;
  const apps = [];
  for (const n of items) {
    if (n.read) continue;
    const k = n.appKey;
    if (!apps.some(a => a.k === k)) apps.push({ k, n });
    if (apps.length >= 3) break;
  }
  box.innerHTML = '';
  for (const { k, n } of apps) {
    const i = document.createElement('span');
    i.className = 'cb-ico';
    const icon = icons[k] || (n.tg ? null : icons[n.iconKey]);
    if (icon) { const im = document.createElement('img'); im.src = icon; im.alt = ''; i.appendChild(im); }
    else { i.textContent = (n.app || '?').trim().charAt(0).toUpperCase(); i.style.background = n.tg ? '#2aabee' : hashColor(k); }
    i.title = n.app || '';
    box.appendChild(i);
  }
}

const ICON_MUTE = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M13.7 21a2 2 0 0 1-3.4 0M18.6 13A17 17 0 0 1 18 8M6.3 6.3A6 6 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.3-5M2 2l20 20"/></svg>';
const ICON_REPLY = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M5 12.5 10 17 19 7"/></svg>';
const ICON_CHECKS = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M2 12.5 6.5 17 15 7M10 16l1 1 9-10"/></svg>';
const ICON_SEND = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10.1 15 12 3.4 13.9z"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function renderNotifList() {
  const list = $('#nList');
  const { items = [], icons = {}, access } = notifState;
  $('.n-count').textContent = items.length ? `· ${items.length}` : '';
  $('#nClear').classList.toggle('hidden', items.length === 0);

  // підказка, якщо Windows не дала доступу
  const acc = $('#nAccess');
  if (access && access !== 'Allowed' && access !== 'Unknown') {
    acc.innerHTML = '';
    acc.append(t('Windows не дає острівцю читати сповіщення. Увімкніть доступ для класичних програм у параметрах конфіденційності.'));
    const btn = document.createElement('button');
    btn.textContent = t('Відкрити параметри Windows');
    btn.addEventListener('click', e => { e.stopPropagation(); myland.openWinSettings('privacy'); });
    acc.appendChild(document.createElement('br'));
    acc.appendChild(btn);
    acc.classList.remove('hidden');
  } else acc.classList.add('hidden');

  // Telegram запущено, а його сповіщення жодного разу не дійшли — підказуємо, що ввімкнути
  const tg = notifState.telegram || {};
  const s = notifState.settings || {};
  const apiOnline = tg.api && tg.api.status === 'online';
  const showTg = !apiOnline && tg.running && !tg.lastNotifAt && !tg.muted && !s.tgHintDismissed && access === 'Allowed';
  $('#nTg').classList.toggle('hidden', !showTg);

  const scroll = list.scrollTop;            // не стрибати на початок при оновленні
  requestAnimationFrame(() => { list.scrollTop = scroll; });
  list.innerHTML = '';
  if (!items.length) {
    list.innerHTML = `<div class="n-empty">
      <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>
      ${t('Немає сповіщень')}</div>`;
    return;
  }

  if (notifState.settings && notifState.settings.groupByApp) { renderGrouped(list, items, icons); return; }
  let lastDay = '';
  for (const n of items.slice(0, 150)) {
    const day = dayLabel(n.time);
    if (day !== lastDay) {
      lastDay = day;
      const h = document.createElement('div');
      h.className = 'n-day';
      h.textContent = day;
      list.appendChild(h);
    }
    list.appendChild(makeNotifItem(n, icons));
  }
}

// ───────── Групування історії за програмою ─────────
const openGroups = new Set();
function renderGrouped(list, items, icons) {
  const groups = new Map();
  for (const n of items.slice(0, 300)) {
    if (!groups.has(n.appKey)) groups.set(n.appKey, []);
    groups.get(n.appKey).push(n);
  }
  for (const [k, arr] of groups) {
    const unread = arr.filter(n => !n.read).length;
    const open = openGroups.has(k);
    const g = document.createElement('div');
    g.className = 'n-group-box' + (open ? ' open' : '');
    const h = document.createElement('div');
    h.className = 'n-ghead';
    h.innerHTML = `<div class="ni-icon"><img alt=""><span class="ni-letter"></span></div>
      <div class="ng-name"></div>
      <span class="ng-unread hidden"></span>
      <span class="ng-count"></span>
      <button class="ng-clear" title="${t('Очистити сповіщення цієї програми')}">${ICON_X}</button>
      <svg class="ng-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>`;
    const first = arr[0];
    fillIcon(h.querySelector('.ni-icon'), icons[k], first.app, first.tg, null);
    h.querySelector('.ng-name').textContent = first.tg && first.tgApi ? 'Telegram' : first.app;
    h.querySelector('.ng-count').textContent = arr.length;
    const un = h.querySelector('.ng-unread');
    if (unread) { un.textContent = unread; un.title = t('Непрочитані: {n}', { n: unread }); un.classList.remove('hidden'); }
    h.addEventListener('click', e => {
      e.stopPropagation();
      if (open) openGroups.delete(k); else openGroups.add(k);
      renderNotifList();
    });
    const clr = h.querySelector('.ng-clear');
    clr.addEventListener('click', e => {
      e.stopPropagation();
      if (clr.dataset.confirm !== '1') {
        clr.dataset.confirm = '1';
        clr.classList.add('confirm');
        clr.title = t('Натисніть ще раз, щоб очистити');
        setTimeout(() => { clr.dataset.confirm = ''; clr.classList.remove('confirm'); }, 2500);
        return;
      }
      openGroups.delete(k);
      myland.notifClearApp(k);
    });
    g.appendChild(h);
    // згорнута група показує останнє сповіщення, розгорнута — усі
    const shown = open ? arr.slice(0, 100) : arr.slice(0, 1);
    for (const n of shown) g.appendChild(makeNotifItem(n, icons, true));
    if (!open && arr.length > 1) {
      const more = document.createElement('div');
      more.className = 'ng-more';
      more.textContent = t('Ще {n}', { n: arr.length - 1 });
      more.addEventListener('click', e => { e.stopPropagation(); openGroups.add(k); renderNotifList(); });
      g.appendChild(more);
    }
    list.appendChild(g);
  }
}

function makeNotifItem(n, icons, inGroup) {
    const el = document.createElement('div');
    el.className = 'n-item' + (n.read ? '' : ' unread') + (inGroup ? ' in-group' : '');
    el.innerHTML = `
      <div class="ni-icon"><img alt=""><span class="ni-letter"></span></div>
      <div class="ni-text">
        <div class="ni-head"><span class="ni-app"></span><span class="ni-time"></span></div>
        <div class="ni-title"></div>
        <div class="ni-body"></div>
      </div>
      <div class="ni-actions">
        ${n.tgApi ? `<button class="ni-reply-btn" title="${t('Відповісти')}">${ICON_REPLY}</button>` : ''}
        ${n.tgApi && !n.tgRead ? `<button class="ni-read-btn" title="${t('Позначити прочитаним у Telegram')}">${ICON_CHECK}</button>` : ''}
        ${/^atoll\./.test(n.appKey) ? '' : `<button class="ni-mute" title="${t('Не показувати від цієї програми')}">${ICON_MUTE}</button>`}
        <button class="ni-del" title="${t('Видалити')}">${ICON_X}</button>
      </div>`;
    fillIcon(el.querySelector('.ni-icon'), icons[n.iconKey] || icons[n.appKey], n.app, n.tg, n);
    el.querySelector('.ni-app').textContent = n.app;
    if (n.tgApi && n.tgRead) {
      const ok = document.createElement('span');
      ok.className = 'ni-readmark';
      ok.title = t('Прочитано в Telegram');
      ok.innerHTML = ICON_CHECKS;
      el.querySelector('.ni-head').insertBefore(ok, el.querySelector('.ni-time'));
    }
    el.querySelector('.ni-time').textContent = relTime(n.time);
    el.querySelector('.ni-title').textContent = n.title || n.app;
    const body = el.querySelector('.ni-body');
    body.textContent = t(n.body || '');
    if (!n.body) body.remove();
    if (n.myReply) {
      const r = document.createElement('div');
      r.className = 'ni-myreply';
      r.textContent = '↩ ' + n.myReply;
      el.querySelector('.ni-text').appendChild(r);
    }
    if (n.tgApi && composeKey === n.key) attachCompose(el, n);

    el.addEventListener('click', () => { if (composeKey !== n.key) myland.notifOpen(n.key); });
    const rb = el.querySelector('.ni-reply-btn');
    if (rb) rb.addEventListener('click', e => { e.stopPropagation(); openCompose(n.key); });
    const kb = el.querySelector('.ni-read-btn');
    if (kb) kb.addEventListener('click', async e => {
      e.stopPropagation();
      kb.disabled = true;
      const r = await myland.tgMarkRead(n.key);
      if (!r.ok) { kb.disabled = false; kb.title = r.error || t('Помилка'); kb.classList.add('err'); }
    });
    el.querySelector('.ni-del').addEventListener('click', e => {
      e.stopPropagation();
      el.style.transition = 'opacity .15s, transform .15s';
      el.style.opacity = '0';
      el.style.transform = 'translateX(20px)';
      setTimeout(() => myland.notifDelete(n.key), 150);
    });
    const mb = el.querySelector('.ni-mute');
    if (mb) mb.addEventListener('click', e => {
      e.stopPropagation();
      myland.notifMute(n.appKey);
    });
    return el;
}
// ───────── Відповідь на повідомлення Telegram ─────────
let composeKey = null;
const drafts = {};

function openCompose(key) {
  composeKey = key;
  myland.setFocus(true);                     // острівцю потрібна клавіатура
  renderNotifList();
}
function closeCompose() {
  if (!composeKey) return;
  composeKey = null;
  myland.setFocus(false);
  renderNotifList();
  if (!pointerInside) {                      // курсор уже пішов — згортаємось
    hovered = false;
    tab = 'home';
    setMode();
  }
}

function attachCompose(el, n) {
  el.classList.add('composing');
  const box = document.createElement('div');
  box.className = 'ni-compose';
  box.innerHTML = `
    <textarea rows="1" placeholder="${n.tgGroup ? t('Відповідь у групу…') : t('Повідомлення…')}"></textarea>
    <button class="ni-send" title="${t('Надіслати (Enter)')}">${ICON_SEND}</button>
    <div class="ni-status"></div>`;
  el.querySelector('.ni-text').appendChild(box);
  const ta = box.querySelector('textarea');
  const status = box.querySelector('.ni-status');
  const sendBtn = box.querySelector('.ni-send');
  ta.value = drafts[n.key] || '';
  const autosize = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 96) + 'px'; };
  autosize();
  box.addEventListener('click', e => e.stopPropagation());
  ta.addEventListener('input', () => { drafts[n.key] = ta.value; autosize(); });

  async function send() {
    const text = ta.value.trim();
    if (!text || sendBtn.disabled) return;
    sendBtn.disabled = true; ta.disabled = true;
    status.textContent = t('Надсилання…');
    status.className = 'ni-status';
    const r = await myland.tgReply(n.key, text);
    if (r.ok) {
      delete drafts[n.key];
      closeCompose();
    } else {
      sendBtn.disabled = false; ta.disabled = false;
      status.textContent = r.error || t('Не вдалося надіслати');
      status.className = 'ni-status err';
      ta.focus();
    }
  }
  sendBtn.addEventListener('click', send);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCompose(); }
  });
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 60);
  setTimeout(() => el.scrollIntoView({ block: 'nearest' }), 80);
}

// клацнули в інше вікно — ховаємо поле (чернетка зберігається)
window.addEventListener('blur', () => { if (composeKey) closeCompose(); });

// оновлюємо «5 хв тому» раз на хвилину
setInterval(() => { if (tab === 'notifs' && hovered) renderNotifList(); }, 60000);

// ───────── Дзвінки Telegram ─────────
var call = null;            // var — щоб setMode бачив змінну ще до цього блоку
function fmtDur(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s2 = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s2)}` : `${pad(m)}:${pad(s2)}`;
}

function renderCall() {
  const inCall = !!call && (call.status === 'active' || call.status === 'outgoing');
  island.classList.toggle('in-call', inCall);
  island.classList.toggle('call-outgoing', !!call && call.status === 'outgoing');
  $('.c-call').classList.toggle('hidden', !inCall);
  if (inCall) {
    $('.c-media').classList.add('hidden');
    $('.c-weather').classList.add('hidden');
  } else {
    // повертаємо звичайний вигляд (музика або погода)
    const has = media.ok && (media.title || media.artist) && media.playing;
    $('.c-media').classList.toggle('hidden', !has);
    $('.c-weather').classList.toggle('hidden', !!has);
  }
  if (!call) { $('#vCall').classList.remove('quick'); return; }

  const n = { tgApi: true, title: call.name, iconKey: call.iconKey };
  $$('.v-call .ni-icon, .e-call .ni-icon').forEach(b => fillIcon(b, call.icon, call.name, true, n));
  $('.call-name').textContent = call.name;
  $('.call-kind').textContent = call.video ? t('Telegram · вхідний відеодзвінок') : t('Telegram · вхідний дзвінок');
  $('.e-call-name').textContent = call.name;
  $('.e-call-status').textContent = call.status === 'outgoing' ? t('Виклик…') : (call.video ? t('Відеодзвінок у Telegram') : t('Дзвінок у Telegram'));
  tickCall();
}
function tickCall() {
  if (!call) return;
  const dur = call.status === 'active' && call.startedAt ? fmtDur(Date.now() - call.startedAt) : '…';
  $('.c-call-t').textContent = call.status === 'outgoing' ? t('Виклик') : dur;
  $('.e-call-timer').textContent = call.status === 'outgoing' ? t('очікування відповіді') : dur;
}
setInterval(tickCall, 1000);

myland.on('call:state', c => {
  call = c && c.status !== 'ended' ? c : null;
  if (isRinging() && toast === 'alarm') {      // дзвінок закрив собою тривогу — повернемо її після нього
    clearTimeout(toastTimer);
    toast = null;
    if (alarmShown) alarmPending.unshift(alarmShown);
  }
  renderCall();
  setMode();
});

$('#cDecline').addEventListener('click', e => {
  e.stopPropagation();
  if (!call) return;
  myland.callDecline(call.id);
  call = null; renderCall(); setMode();
});
$('#cAnswer').addEventListener('click', e => {
  e.stopPropagation();
  myland.callAnswer();
  $('.call-kind').textContent = t('Відкриваю Telegram — прийміть дзвінок там');
});
$('#cMsg').addEventListener('click', e => { e.stopPropagation(); $('#vCall').classList.add('quick'); $('#cQuick').classList.remove('hidden'); });
$('#cQBack').addEventListener('click', e => { e.stopPropagation(); $('#vCall').classList.remove('quick'); $('#cQuick').classList.add('hidden'); });
$$('#cQuick [data-q]').forEach(b => b.addEventListener('click', async e => {
  e.stopPropagation();
  if (!call) return;
  const id = call.id;
  call = null; renderCall(); setMode();
  $('#cQuick').classList.add('hidden');
  await myland.callMessage(id, t(b.dataset.q));
}));
$('#eCallOpen').addEventListener('click', e => { e.stopPropagation(); myland.callAnswer(); });
$('#eCallEnd').addEventListener('click', e => {
  e.stopPropagation();
  if (!call) return;
  myland.callDecline(call.id);
});

// ───────── Обрані програми ─────────
let favs = { items: [], icons: {} };
let appsError = '';
function appsHeight() {
  const n = favs.items.length;
  const rows = Math.max(1, Math.min(3, Math.ceil(n / 6)));
  return n ? 66 + rows * 78 + (appsError ? 16 : 0) : 160;
}
function renderApps() {
  const g = $('#aGrid');
  g.innerHTML = '';
  if (!favs.items.length) {
    g.innerHTML = '<div class="a-empty"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" opacity=".5"><rect x="4" y="4" width="6" height="6" rx="1.6"/><rect x="14" y="4" width="6" height="6" rx="1.6"/><rect x="4" y="14" width="6" height="6" rx="1.6"/><path d="M17 14v6M14 17h6"/></svg><span></span><button></button></div>';
    g.querySelector('span').textContent = t('Перетягніть сюди програму, ярлик або папку — або додайте зі списку в налаштуваннях');
    const b = g.querySelector('button');
    b.textContent = t('Додати програми');
    b.addEventListener('click', e => { e.stopPropagation(); myland.openSettings('launch'); });
    return;
  }
  for (const f of favs.items) {
    const b = document.createElement('button');
    b.className = 'a-tile';
    b.title = f.name;
    b.innerHTML = '<div class="a-ico"></div><div class="a-name"></div>';
    const ico = b.querySelector('.a-ico');
    const icon = favs.icons[f.id];
    if (icon) { const im = document.createElement('img'); im.src = icon; im.alt = ''; ico.appendChild(im); }
    else { ico.textContent = initials(f.name); ico.style.background = hashColor(f.id); }
    b.querySelector('.a-name').textContent = f.name;
    b.addEventListener('click', async e => {
      e.stopPropagation();
      b.classList.remove('launched'); void b.offsetWidth; b.classList.add('launched');
      const r = await myland.favLaunch(f.id);
      appsError = r && r.ok === false && r.error ? r.error : '';
      if (appsError) { renderApps(); setMode(); setTimeout(() => { appsError = ''; renderApps(); setMode(); }, 4000); }
    });
    g.appendChild(b);
  }
  if (appsError) {
    const er = document.createElement('div');
    er.className = 'a-err';
    er.textContent = appsError;
    g.appendChild(er);
  }
}
myland.on('fav:list', p => {
  favs = p || { items: [], icons: {} };
  renderApps();
  if (tab === 'apps') setMode();
});

// Перетягування файлів на острівець → в обрані
let dragDepth = 0;
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  dragDepth++;
  island.classList.add('dragging');
});
window.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; island.classList.remove('dragging'); } });
window.addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  island.classList.remove('dragging');
  const paths = [...(e.dataTransfer ? e.dataTransfer.files : [])].map(f => myland.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  const r = await myland.favAddPaths(paths);
  appsError = r && !r.ok && r.error ? r.error : '';
  hovered = true;
  setTab('apps');
  if (appsError) setTimeout(() => { appsError = ''; renderApps(); setMode(); }, 4000);
});

// ───────── Гучність ─────────
const prefs = { volTarget: 'app', capsIndicator: true, eqStyle: 'bars' };
island.dataset.eq = 'bars';
let volTouchedAt = 0;      // поки користувач крутить повзунок, не перебиваємо його значеннями з мосту
let volLocal = null;
let volBeforeMute = 0.5;
function currentVol() {
  const v = media && media.vol;
  if (!v) return null;
  if (prefs.volTarget !== 'master' && typeof v.app === 'number' && v.app >= 0) return { value: v.app, target: 'app' };
  if (typeof v.master === 'number' && v.master >= 0) return { value: v.master, target: 'master' };
  return null;
}
function showVolume(val) {
  const pct = Math.round(val * 100);
  const r = $('#volRange');
  if (document.activeElement !== r || Date.now() - volTouchedAt > 300) r.value = pct;
  r.style.setProperty('--p', pct + '%');
  $('#volVal').textContent = pct + '%';
  [$('#volBtn'), $('#volMute')].forEach(b => {
    b.classList.toggle('vol-zero', pct === 0);
    b.classList.toggle('vol-low', pct > 0 && pct < 40);
  });
}
function renderVolume() {
  const cv = currentVol();
  $('#volBtn').classList.toggle('hidden', !cv);
  if (!cv) { island.classList.remove('vol-open'); return; }
  $('#volBtn').title = cv.target === 'app'
    ? t('Гучність: {app}', { app: prettyApp(media.app) || t('програма') })
    : t('Гучність системи');
  if (Date.now() - volTouchedAt < 1500 && volLocal !== null) { showVolume(volLocal); return; }
  showVolume(cv.value);
}
function applyVolume(val) {
  val = Math.max(0, Math.min(1, val));
  volLocal = val;
  volTouchedAt = Date.now();
  showVolume(val);
  myland.setVolume(val);
}
$('#volBtn').addEventListener('click', e => { e.stopPropagation(); island.classList.toggle('vol-open'); renderVolume(); });
$('#volRange').addEventListener('input', e => { e.stopPropagation(); applyVolume(Number(e.target.value) / 100); });
$('#volMute').addEventListener('click', e => {
  e.stopPropagation();
  const cur = volLocal !== null && Date.now() - volTouchedAt < 1500 ? volLocal : (currentVol() || { value: 0 }).value;
  if (cur > 0) { volBeforeMute = cur; applyVolume(0); } else applyVolume(volBeforeMute || 0.5);
});
// коліщатко миші над блоком музики — гучність ±5%
let volHideTimer = null;
$('.e-media').addEventListener('wheel', e => {
  const cv = currentVol();
  if (!cv) return;
  e.preventDefault();
  const base = volLocal !== null && Date.now() - volTouchedAt < 1500 ? volLocal : cv.value;
  applyVolume(Math.round((base + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100);
  if (!island.classList.contains('vol-open')) {
    island.classList.add('vol-open');
    clearTimeout(volHideTimer);
    volHideTimer = setTimeout(() => island.classList.remove('vol-open'), 2500);
  } else clearTimeout(volHideTimer);
}, { passive: false });

// ───────── Caps Lock ─────────
let capsState = false;
function renderCaps() {
  const show = capsState && prefs.capsIndicator;
  $('.caps-badge').classList.toggle('hidden', !show);
  $$('.lang-badge').forEach(b => b.classList.toggle('caps-on', !!show));
}
myland.on('state:caps', c => {
  capsState = !!c.on;
  renderCaps();
  refreshCompact();
  if (c.changed && prefs.capsIndicator && canToast()) {
    $('.t-code').textContent = '⇪';
    $('.t-name').textContent = capsState ? t('Caps Lock увімкнено') : t('Caps Lock вимкнено');
    showToast('caps', 1300);
  }
});
myland.on('state:prefs', p => {
  Object.assign(prefs, p || {});
  island.dataset.eq = prefs.eqStyle || 'bars';
  renderCaps();
  renderVolume();
  eqViz.sync();
  refreshCompact();
});

// ───────── Живий еквалайзер ─────────
// Бере системний звук (WASAPI loopback через захоплення екрана Chromium, відео одразу вимикається),
// рахує спектр Web Audio; рухає стовпчики painter. Звук нікуди не записується й не надсилається.
const eqViz = (() => {
  let stream = null, ctx = null, analyser = null, data = null, starting = false;
  let failed = 0, idleTimer = null;
  const levels = new Array(7).fill(0);
  const peaks = new Array(7).fill(0.25);
  const floors = new Array(7).fill(0);
  // скільки смуг показує кожен стиль
  const COUNT = { bars: 4, spectrum: 7, wave: 5, dots: 4, pulse: 1 };
  // межі смуг — рівномірно в логарифмічній шкалі 40 Гц…10 кГц
  const bandsFor = n => Array.from({ length: n }, (_, i) => [40 * Math.pow(250, i / n), 40 * Math.pow(250, (i + 1) / n)]);
  let BANDS = bandsFor(4), bandN = 4;

  function wanted() { return prefs.eqReactive !== false && island.classList.contains('is-playing') && failed < 3; }

  async function start() {
    if (stream || starting) return;
    starting = true;
    try {
      const id = await myland.eqSource();
      if (!id) throw new Error('no screen source');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: 'desktop' } },
        video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 16, maxHeight: 16, maxFrameRate: 1 } }
      });
      stream.getVideoTracks().forEach(t => t.stop());           // картинка не потрібна
      if (!stream.getAudioTracks().length) throw new Error('no audio track');
      // змінили пристрій виводу (навушники ↔ колонки) — потік обривається: перепідключаємось
      stream.getAudioTracks().forEach(tr => tr.addEventListener('ended', () => {
        myland.eqLog('звуковий потік обірвався — перепідключаюсь');
        stop(); setTimeout(sync, 500);
      }));
      ctx = new AudioContext({ sinkId: { type: 'none' } });      // лише слухаємо: пристрій виводу не займаємо
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.55;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -20;
      ctx.createMediaStreamSource(stream).connect(analyser);   // до динаміків не під'єднуємо — без луни
      data = new Uint8Array(analyser.frequencyBinCount);
      failed = 0;
    } catch (e) {
      failed++;
      myland.eqLog('не вдалося отримати звук: ' + (e && e.message || e) + (failed >= 3 ? ' — повертаюсь до анімації' : ''));
      stop();
    } finally { starting = false; }
  }

  function stop() {
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    if (ctx) { ctx.close().catch(() => {}); ctx = null; }
    analyser = null;
  }

  // рівні смуг 0…1 для поточного стилю
  function read() {
    const style = prefs.eqStyle || 'bars';
    if (!analyser) return fake(COUNT[style] || 4);
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    analyser.getByteFrequencyData(data);
    const hz = ctx.sampleRate / analyser.fftSize;
    // «Пульс» — одна загальна гучність, тож рахуємо 4 смуги й беремо середнє
    const n = style === 'pulse' ? 4 : (COUNT[style] || 4);
    if (n !== bandN) {
      // інший стиль — інші смуги: межі гучності переносимо із сусідніх смуг, щоб не було «провалу»
      const pk = peaks.slice(0, bandN), fl = floors.slice(0, bandN);
      for (let b = 0; b < n; b++) { const j = Math.min(bandN - 1, Math.floor(b * bandN / n)); peaks[b] = pk[j]; floors[b] = fl[j]; }
      bandN = n; BANDS = bandsFor(n);
    }
    for (let b = 0; b < n; b++) {
      const [lo, hi] = BANDS[b];
      const i0 = Math.max(1, Math.floor(lo / hz)), i1 = Math.min(data.length - 1, Math.ceil(hi / hz));
      let sum = 0, mx = 0;
      for (let i = i0; i <= i1; i++) { sum += data[i]; if (data[i] > mx) mx = data[i]; }
      const v = (sum / (i1 - i0 + 1) * 0.6 + mx * 0.4) / 255;
      // автопідсилення по кожній смузі: стовпчики ходять у межах недавнього діапазону гучності,
      // тож живі і на тихій, і на гучній музиці, і не «залипають» угорі
      peaks[b] = Math.max(v, peaks[b] - 0.005, 0.15);
      floors[b] = v < floors[b] ? v : floors[b] + (v - floors[b]) * 0.025;
      const target = v < 0.03 ? 0 : Math.max(0, Math.min(1, (v - floors[b] * 0.85) / Math.max(0.08, peaks[b] - floors[b] * 0.85)));
      levels[b] += (target - levels[b]) * (target > levels[b] ? 0.7 : 0.3);   // швидкий підйом, плавний спад
    }
    if (style === 'pulse') return [Math.pow(levels.slice(0, n).reduce((a, x) => a + x, 0) / n, 1.2)];
    return levels.slice(0, n).map(x => Math.pow(x, 1.3));
  }
  // без живого звуку стовпчики просто гойдаються в темпі настрою
  const SHIFT = [0, .3, .6, .15, .45, .8, .25];
  const fake = n => SHIFT.slice(0, n).map(s => .05 + .95 * wave(performance.now() / beatMs.eq + s));

  function sync() {
    clearTimeout(idleTimer);
    if (wanted()) start();
    // пауза: захоплення звуку відпускаємо через 10 с
    else if (stream) idleTimer = setTimeout(stop, prefs.eqReactive === false ? 0 : 10000);
  }
  return { sync, stop, read };
})();

// ───────── Малювання стовпчиків, світіння й тривоги ─────────
// Кожен кадр прозорого вікна дорогий (хоч би змінився один піксель), тому все, що рухається довго,
// малюється тут разом, в одному кадрі, 24 рази на секунду,
// лише видиме й лише коли змінилося. Коли нічого не рухається — таймер стоїть.
const painter = (() => {
  const FRAME = 42;   // мс
  let timer = null, step = 0;
  const has = c => island.classList.contains(c);
  const chip = $('.c-alarm'), dot = $('.c-alarm i');
  const last = new Map();
  function put(el, prop, v) {
    if (last.get(el) === v) return;
    last.set(el, v);
    if (v === null) el.style.removeProperty(prop); else el.style.setProperty(prop, v);
  }
  // що зараз видно
  function scene() {
    const playing = has('is-playing'), call = has('call'), yellow = has('alarm-yellow');
    const eq = !playing || call ? '' : has('compact') ? '.v-compact' : has('toast') && toast === 'track' ? '.v-toast' : '';
    const glow = call ? 0 : has('alarm') ? (yellow ? 0 : 2400) : playing && has('beat') ? beatMs.pulse : 0;
    const blink = has('compact') && !chip.classList.contains('hidden') && !chip.classList.contains('yellow');
    return { eq, glow, blink };
  }
  function draw() {
    const s = scene(), now = performance.now();
    if (s.eq) {
      const lv = eqViz.read(), els = $$(s.eq + ' .eq i');
      lv.forEach((x, i) => put(els[i], '--l', (Math.round(x * 44) / 44).toFixed(3)));   // чверть пікселя
    }
    if (s.glow) put(island, '--g', wave(now / s.glow).toFixed(2));
    if (s.blink) put(dot, 'opacity', (1 - .75 * wave(now / 1200)).toFixed(1));
  }
  function sync() {
    const s = scene();
    const ms = s.eq || (s.glow && s.glow < 1200) ? FRAME : s.glow || s.blink ? 80 : 0;
    if (!s.glow) put(island, '--g', null);
    if (!s.blink) put(dot, 'opacity', null);
    if (ms === step) return;
    clearInterval(timer);
    step = ms;
    timer = ms ? setInterval(draw, ms) : null;
  }
  const watch = new MutationObserver(sync);
  watch.observe(island, { attributes: true, attributeFilter: ['class', 'data-toast'] });
  watch.observe(chip, { attributes: true, attributeFilter: ['class'] });
  return { sync };
})();


// ───────── Віджети ─────────
let wprefs = { lyrics: { enabled: true, compact: true }, shots: { enabled: true }, privacy: { enabled: true, toast: true },
  bluetooth: { enabled: true, toast: true }, osd: { volume: true, brightness: true }, fx: { enabled: true } };
myland.on('state:widgets', p => { wprefs = p || wprefs; renderFxCompact(); updateLyricLine(true); if (tab === 'widgets') renderWidgets(); });

// ── Текст пісні ──
let lyr = { status: 'none' }, lyrIdx = -2, lyrFlip = false;
const LYR_LEAD = 250;   // мс: рядок з'являється трохи раніше — так природніше
function mediaPosMs() {
  if (!media.ok || !media.duration) return 0;
  const now = Date.now();
  const base = (media.updated > 1e12 && Math.abs(now - media.updated) < 6 * 3600e3) ? media.updated : media.receivedAt;
  const pos = media.position + (media.playing ? (now - base) / 1000 : 0);
  return Math.min(Math.max(pos, 0), media.duration) * 1000;
}
function lyrActive() {
  return lyr.status === 'ok' && media.ok && lyr.key === `${media.title}|${media.artist}`;
}
function lyrIndexAt(ms) {
  const a = lyr.synced || [];
  let lo = 0, hi = a.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m][0] <= ms) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}
function updateLyricLine(force) {
  const synced = lyrActive() && (lyr.synced || []).length > 0;
  const idx = synced ? lyrIndexAt(mediaPosMs() + LYR_LEAD) : -1;
  const line = idx >= 0 ? lyr.synced[idx][1] : '';
  const show = !!(wprefs.lyrics && wprefs.lyrics.enabled && wprefs.lyrics.compact && synced && media.playing && line);
  const was = island.classList.contains('lyric-on');
  island.classList.toggle('lyric-on', show);
  $('.c-lyric').classList.toggle('hidden', !show);
  if (show && (idx !== lyrIdx || force)) {
    // два шари, що змінюють один одного: новий рядок «випливає» знизу
    lyrFlip = !lyrFlip;
    const inEl = $(lyrFlip ? '.cl-a' : '.cl-b'), outEl = $(lyrFlip ? '.cl-b' : '.cl-a');
    inEl.textContent = line; inEl.className = inEl.className.replace(/ (in|out)/g, '') + ' in';
    outEl.className = outEl.className.replace(/ (in|out)/g, '') + ' out';
  }
  if (idx !== lyrIdx || force) { lyrIdx = idx; if (tab === 'lyrics') highlightLyrics(); }
  if (show !== was) refreshCompact();
}
setInterval(() => updateLyricLine(false), 150);
myland.on('lyrics', p => {
  lyr = p || { status: 'none' };
  lyrIdx = -2;
  updateLyricLine(true);
  if (tab === 'lyrics') renderLyrics();
});
function renderLyrics() {
  $('.lyr-song').textContent = media.ok ? media.title : '';
  $('.lyr-artist').textContent = media.ok && media.artist ? ' · ' + media.artist : '';
  const box = $('#lyrList');
  box.innerHTML = '';
  const msg = text => { const d = document.createElement('div'); d.className = 'lyr-msg'; d.textContent = text; box.appendChild(d); };
  if (!media.ok) return msg(t('Зараз нічого не грає'));
  if (!wprefs.lyrics || !wprefs.lyrics.enabled) return msg(t('Текст пісні вимкнено в налаштуваннях'));
  if (lyr.status === 'loading' || lyr.key !== `${media.title}|${media.artist}`) return msg(t('Шукаю текст…'));
  if (lyr.status !== 'ok') return msg(t('Текст цієї пісні не знайдено'));
  const lines = (lyr.synced && lyr.synced.length) ? lyr.synced.map(x => x[1]) : (lyr.plain || []);
  box.classList.toggle('plain', !(lyr.synced && lyr.synced.length));
  lines.forEach((txt, i) => {
    const d = document.createElement('div');
    d.className = 'lyr-line' + (txt ? '' : ' gap');
    d.textContent = txt || '♪';
    d.dataset.i = i;
    box.appendChild(d);
  });
  highlightLyrics(true);
}
function highlightLyrics(instant) {
  const box = $('#lyrList');
  if (box.classList.contains('plain')) return;
  box.querySelectorAll('.lyr-line.cur, .lyr-line.past').forEach(e => e.classList.remove('cur', 'past'));
  box.querySelectorAll('.lyr-line').forEach(e => { if (+e.dataset.i < lyrIdx) e.classList.add('past'); });
  const cur = box.querySelector(`.lyr-line[data-i="${lyrIdx}"]`);
  if (cur) {
    cur.classList.add('cur');
    box.scrollTo({ top: cur.offsetTop - box.clientHeight / 2 + cur.offsetHeight / 2, behavior: instant ? 'auto' : 'smooth' });
  }
}
$('#lyrBtn').addEventListener('click', e => { e.stopPropagation(); setTab('lyrics'); });
$('#lyrBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });

// ── Скріншоти ──
let shotNow = null;
myland.on('shot:new', s => {
  shotNow = s;
  $('.ts-img').src = s.thumb;
  $('.ts-title').textContent = t('Знімок екрана');
  $('.ts-sub').textContent = t('{w}×{h} · у буфері', { w: s.w, h: s.h });
  $('#tsSave').textContent = t('Зберегти');
  $('#tsSave').dataset.saved = '';
  if (hovered || (typeof call !== 'undefined' && call) || toast === 'event' || toast === 'update') return;
  showToast('shot', 8000);
});
$('.ts-img').addEventListener('click', e => { e.stopPropagation(); if (shotNow) myland.shotOpen(shotNow.id); closeSticky(); });
$('#tsSave').addEventListener('click', async e => {
  e.stopPropagation();
  if (!shotNow) return;
  if ($('#tsSave').dataset.saved) { myland.shotShow(shotNow.id); closeSticky(); return; }
  const r = await myland.shotSave(shotNow.id);
  if (r && r.ok) {
    $('.ts-sub').textContent = t('Збережено: {f}', { f: r.path.split(/[\\/]/).slice(-2).join('\\') });
    $('#tsSave').textContent = t('Показати');
    $('#tsSave').dataset.saved = '1';
    clearTimeout(toastTimer); toastTimer = setTimeout(closeSticky, 5000);
  } else $('.ts-sub').textContent = t('Не вдалося зберегти');
});
$('#tsEdit').addEventListener('click', e => { e.stopPropagation(); if (shotNow) myland.shotEdit(shotNow.id); closeSticky(); });
$('#tsClose').addEventListener('click', e => { e.stopPropagation(); closeSticky(); });

// ── Табло гучності та яскравості ──
myland.on('osd', o => {
  if (hovered || (typeof call !== 'undefined' && call) || toast === 'notif' || STICKY.includes(toast)) return;
  const pct = Math.round((o.v || 0) * 100);
  const el = $('#tOsd');
  el.classList.toggle('br', o.kind === 'br');
  el.classList.toggle('muted', o.kind === 'vol' && (o.muted || pct === 0));
  el.classList.toggle('low', o.kind === 'vol' && pct > 0 && pct < 34);
  $('.to-bar i').style.width = (o.kind === 'vol' && o.muted ? 0 : pct) + '%';
  $('.to-val').textContent = o.kind === 'vol' && o.muted ? t('Вимк.') : pct;
  showToast('osd', 1400);
});

// ── Мікрофон і камера ──
let priv = { mic: [], cam: [] };
myland.on('priv:state', p => {
  priv = { mic: (p && p.mic) || [], cam: (p && p.cam) || [] };
  const any = priv.mic.length || priv.cam.length;
  $('.c-priv').classList.toggle('hidden', !any || !(wprefs.privacy && wprefs.privacy.enabled));
  $('.pv-mic').classList.toggle('hidden', !priv.mic.length);
  $('.pv-cam').classList.toggle('hidden', !priv.cam.length);
  $('.pv-mic').title = t('Мікрофон') + ': ' + priv.mic.join(', ');
  $('.pv-cam').title = t('Камера') + ': ' + priv.cam.join(', ');
  const st = p && p.started;
  if (st && p.toast && (st.cam.length || st.mic.length) && canToast()) {
    const cam = st.cam.length > 0;
    $('#tPriv').classList.toggle('cam', cam);
    $('.tp-text').textContent = `${cam ? t('Камера') : t('Мікрофон')} · ${(cam ? st.cam : st.mic).join(', ')}`;
    showToast('priv', 2600);
  }
  refreshCompact();
  if (tab === 'widgets') renderWidgets();
});

// ── Bluetooth ──
const BT_ICONS = {
  audio: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  watch: '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6l1-3.5h4L15 6M9 18l1 3.5h4L15 18"/>',
  gamepad: '<path d="M7 8h10a5 5 0 0 1 4.6 7l-.6 1.6a2.4 2.4 0 0 1-4 .7L15 15H9l-2 2.3a2.4 2.4 0 0 1-4-.7L2.4 15A5 5 0 0 1 7 8z"/><path d="M7 11.5h3M8.5 10v3"/>',
  other: '<path d="M7 7l10 10-5 5V2l5 5L7 17"/>'
};
const btSvg = k => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${BT_ICONS[k] || BT_ICONS.other}</svg>`;
let btList = [];
myland.on('bt:state', list => { btList = Array.isArray(list) ? list : []; if (tab === 'widgets') renderWidgets(); });
myland.on('bt:event', e => {
  const d = e.device || {};
  $('.tb-icon').innerHTML = btSvg(d.kind);
  $('.tb-title').textContent = d.name || 'Bluetooth';
  const bat = d.battery != null ? d.battery : null;
  $('.tb-sub').textContent = e.type === 'connected' ? t('Підключено') + (bat != null ? ` · ${bat}%` : '')
    : e.type === 'disconnected' ? t('Відключено')
    : t('Низький заряд · {p}%', { p: bat });
  const el = $('#tBt');
  el.classList.toggle('off', e.type === 'disconnected');
  el.classList.toggle('low', e.type === 'low');
  $('.tb-bat').classList.toggle('hidden', bat == null || e.type === 'disconnected');
  $('.tb-bat i').style.width = (bat || 0) + '%';
  if (!canToast()) return;
  showToast('bt', e.type === 'low' ? 6000 : 3500);
});

// ── Курси валют ──
let fx = { items: [] };
const fxFmt = v => v.toLocaleString(I18N.locale(), { minimumFractionDigits: v < 1 ? 4 : 2, maximumFractionDigits: v < 1 ? 4 : 2 });
myland.on('fx:state', p => { fx = p || fx; renderFxCompact(); if (tab === 'widgets') renderWidgets(); });
function renderFxCompact() {
  const chip = $('.c-fx');
  const it = fx.enabled && fx.compact && (fx.items || []).find(x => x.cc === fx.compact);
  chip.classList.toggle('hidden', !it);
  if (it) {
    const dir = it.prev ? Math.sign(Math.round((it.value - it.prev) * 1e4)) : 0;
    chip.className = 'c-fx' + (dir > 0 ? ' up' : dir < 0 ? ' down' : '');
    chip.textContent = `${it.sym || it.cc} ${fxFmt(it.value)}`;
    chip.title = `${it.name}: ${fxFmt(it.value)} ${fx.base} · ${t('НБУ на {d}', { d: fx.date })}`;
  }
  refreshCompact();
}

// ── Вкладка «Віджети» ──
function renderWidgets() {
  const box = $('#wdgList');
  box.innerHTML = '';
  const sec = (title, sub) => {
    const h = document.createElement('div'); h.className = 'n-day wdg-h';
    h.textContent = title;
    if (sub) { const s = document.createElement('span'); s.textContent = sub; h.appendChild(s); }
    box.appendChild(h);
  };
  const empty = text => { const d = document.createElement('div'); d.className = 'wdg-empty'; d.textContent = text; box.appendChild(d); };
  if (wprefs.fx && wprefs.fx.enabled) {
    sec(t('Курси валют'), fx.date ? t('НБУ на {d}', { d: fx.date }) : '');
    if (!(fx.items || []).length) empty(fx.date ? t('Виберіть валюти в налаштуваннях') : t('Завантаження курсів…'));
    const grid = document.createElement('div'); grid.className = 'fx-grid';
    for (const it of fx.items || []) {
      const diff = it.prev ? it.value - it.prev : 0;
      const dir = Math.sign(Math.round(diff * 1e4));
      const c = document.createElement('div'); c.className = 'fx-card' + (dir > 0 ? ' up' : dir < 0 ? ' down' : '');
      c.innerHTML = `<div class="fx-top"><b></b><span class="fx-d"></span></div><div class="fx-v"></div><div class="fx-n"></div>`;
      c.querySelector('b').textContent = it.cc;
      c.querySelector('.fx-d').textContent = dir ? `${dir > 0 ? '▲' : '▼'} ${fxFmt(Math.abs(diff))}` : '—';
      c.querySelector('.fx-v').textContent = `${fxFmt(it.value)} ${fx.baseSym || fx.base}`;
      c.querySelector('.fx-n').textContent = it.name;
      c.title = it.name;
      grid.appendChild(c);
    }
    if ((fx.items || []).length) box.appendChild(grid);
  }
  if (wprefs.bluetooth && wprefs.bluetooth.enabled) {
    sec('Bluetooth');
    if (!btList.length) empty(t('Немає підключених пристроїв'));
    for (const d of btList) {
      const r = document.createElement('div'); r.className = 'wdg-row';
      r.innerHTML = `<div class="wr-ico">${btSvg(d.kind)}</div><div class="wr-name"></div>` +
        (d.battery != null ? `<div class="wr-bat${d.battery <= 20 ? ' low' : ''}"><i style="width:${d.battery}%"></i></div><span class="wr-pct">${d.battery}%</span>` : '');
      r.querySelector('.wr-name').textContent = d.name;
      box.appendChild(r);
    }
  }
  if (wprefs.privacy && wprefs.privacy.enabled) {
    sec(t('Мікрофон і камера'));
    if (!priv.mic.length && !priv.cam.length) empty(t('Зараз ніхто не використовує'));
    for (const [list, cls, label] of [[priv.cam, 'cam', t('Камера')], [priv.mic, 'mic', t('Мікрофон')]]) {
      for (const n of list) {
        const r = document.createElement('div'); r.className = 'wdg-row';
        r.innerHTML = `<span class="wr-dot ${cls}"></span><div class="wr-name"></div><span class="wr-tag"></span>`;
        r.querySelector('.wr-name').textContent = n;
        r.querySelector('.wr-tag').textContent = label;
        box.appendChild(r);
      }
    }
  }
  if (!box.children.length) empty(t('Усі віджети вимкнено в налаштуваннях'));
}
$('#wdgBtn').addEventListener('click', e => { e.stopPropagation(); setTab('widgets'); });
$('#wdgBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });

// ───────── Оновлення ─────────
myland.on('update:notify', n => {
  if (!n || !n.version) return;
  const title = n.kind === 'installed' ? t('Atoll оновлено до версії {v}', { v: n.version })
    : n.kind === 'downloaded' ? t('Оновлення {v} готове', { v: n.version })
    : t('Доступна нова версія Atoll {v}', { v: n.version });
  const sub = n.kind === 'installed' ? t('Подивіться, що змінилося')
    : n.kind === 'downloaded' ? t('Встановиться після перезапуску')
    : t('Завантажується у фоні…');
  $('.tu-title').textContent = title;
  $('.tu-sub').textContent = sub;
  $('#tuInstall').classList.toggle('hidden', n.kind !== 'downloaded');
  if (hovered || (typeof call !== 'undefined' && call)) return;   // не перебиваємо розгорнутий острівець і дзвінок
  showToast('update', 12000);
});
$('#tuNotes').addEventListener('click', e => { e.stopPropagation(); toast = null; setMode(); myland.openSettings('whatsnew'); });
$('#tuInstall').addEventListener('click', e => { e.stopPropagation(); myland.updateInstall(); });
$('#tuClose').addEventListener('click', e => { e.stopPropagation(); clearTimeout(toastTimer); toast = null; setMode(); });

// ───────── Календар і нагадування ─────────
let cal = { items: [], settings: { leadMin: 10, compactNext: true, compactWindow: 60 }, hasFeeds: false };
let remFormOpen = false;
let remPick = 15;                     // вибраний час: хвилини, 'tomorrow' або 'custom'
const hmFmt = new Intl.DateTimeFormat(I18N.locale(), { hour: '2-digit', minute: '2-digit' });
const monFmt = new Intl.DateTimeFormat(I18N.locale(), { month: 'short' });

function calDayLabel(ms) {
  const d = new Date(ms), now = new Date();
  const tm = new Date(now); tm.setDate(now.getDate() + 1);
  if (d.toDateString() === now.toDateString()) return t('Сьогодні');
  if (d.toDateString() === tm.toDateString()) return t('Завтра');
  return fullDate(d);
}
function calWhen(o) {
  if (o.allDay) return t('Весь день');
  return o.end > o.start ? `${hmFmt.format(o.start)} – ${hmFmt.format(o.end)}` : hmFmt.format(o.start);
}
function untilText(ms) {
  const min = Math.round((ms - Date.now()) / 60000);
  if (min <= 0) return t('зараз');
  if (min < 60) return t('{n} хв', { n: min });
  const h = Math.floor(min / 60), m = min % 60;
  return m ? t('{h} год {m} хв', { h, m }) : t('{h} год', { h });
}
// найближча подія (не на весь день), що ще не закінчилась
function nextEvent() {
  const now = Date.now();
  return (cal.items || []).find(o => !o.allDay && o.start > now - 5 * 60000);
}

function renderCalCompact() {
  const n = nextEvent();
  const s = cal.settings || {};
  const now = Date.now();
  const show = !!n && s.compactNext !== false && n.start - now <= (s.compactWindow || 60) * 60000;
  const chip = $('.c-event');
  chip.classList.toggle('hidden', !show);
  if (show) {
    $('.c-ev-dot').style.background = n.color || 'var(--accent)';
    $('.c-ev-t').textContent = n.start <= now ? t('зараз') : untilText(n.start);
    chip.title = `${n.title} · ${calWhen(n)}`;
    chip.classList.toggle('soon', n.start - now <= 5 * 60000);
  }
  // рядок «Далі» під годинником — найближча подія сьогодні
  const en = $('#eNext');
  const today = n && new Date(n.start).toDateString() === new Date().toDateString();
  en.classList.toggle('hidden', !today);
  if (today) {
    en.querySelector('.e-next-dot').style.background = n.color || 'var(--accent)';
    en.querySelector('span').textContent = `${n.start <= now ? t('Зараз') : hmFmt.format(n.start)} · ${n.title || t('Подія')}`;
  }
  refreshCompact();
}

function renderCal() {
  const list = $('#calList');
  const items = cal.items || [];
  list.innerHTML = '';
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'n-empty';
    e.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg><span></span>';
    e.querySelector('span').textContent = cal.hasFeeds ? t('Найближчого тижня подій немає') : t('Підключіть календар Google, Outlook чи iCloud — події з’являться тут, а острівець нагадає про них');
    if (!cal.hasFeeds) {
      const b = document.createElement('button');
      b.className = 'n-empty-btn';
      b.textContent = t('Підключити календар');
      b.addEventListener('click', ev => { ev.stopPropagation(); myland.openSettings('calendar'); });
      e.appendChild(b);
    }
    list.appendChild(e);
    return;
  }
  const now = Date.now();
  let lastDay = '';
  for (const o of items) {
    const day = calDayLabel(Math.max(o.start, o.allDay ? now : o.start));
    if (day !== lastDay) {
      lastDay = day;
      const h = document.createElement('div');
      h.className = 'n-day';
      h.textContent = day;
      list.appendChild(h);
    }
    const el = document.createElement('div');
    const live = !o.allDay && o.start <= now && o.end > now;
    el.className = 'cal-item' + (live ? ' live' : '') + (o.reminder ? ' rem' : '');
    el.style.setProperty('--c', o.color || 'var(--accent)');
    el.innerHTML = `<div class="ci-time"><b></b><span></span></div>
      <div class="ci-text"><div class="ci-title"></div><div class="ci-sub"></div></div>
      <div class="ci-act"></div>`;
    const tm = el.querySelector('.ci-time');
    if (o.allDay) { tm.querySelector('b').textContent = t('Весь'); tm.querySelector('span').textContent = t('день'); }
    else {
      tm.querySelector('b').textContent = hmFmt.format(o.start);
      tm.querySelector('span').textContent = o.end > o.start ? hmFmt.format(o.end) : '';
    }
    el.querySelector('.ci-title').textContent = (o.reminder ? '⏰ ' : '') + (o.title || t('Без назви'));
    const sub = [];
    if (live) sub.push(t('Іде зараз'));
    else if (!o.allDay && o.start > now && o.start - now < 3 * 3600000) sub.push(t('через {t}', { t: untilText(o.start) }));
    if (o.location && !/^https?:\/\//i.test(o.location)) sub.push(o.location);
    if (o.calName) sub.push(o.calName);
    el.querySelector('.ci-sub').textContent = sub.join(' · ');
    const act = el.querySelector('.ci-act');
    if (o.join) {
      const b = document.createElement('button');
      b.className = 'ci-join' + (live || (o.start - now < 15 * 60000 && o.start > now) ? ' hot' : '');
      b.textContent = t('Приєднатися');
      b.addEventListener('click', e => { e.stopPropagation(); myland.calOpen(o.join); });
      act.appendChild(b);
    }
    if (o.reminder) {
      const x = document.createElement('button');
      x.className = 'ci-del';
      x.title = t('Видалити нагадування');
      x.innerHTML = ICON_X;
      x.addEventListener('click', e => { e.stopPropagation(); myland.calRemoveReminder(o.id); });
      act.appendChild(x);
    }
    list.appendChild(el);
  }
}

myland.on('cal:state', p => {
  cal = p || cal;
  renderCalCompact();
  if (tab === 'cal') renderCal();
});
setInterval(() => { renderCalCompact(); if (tab === 'cal' && hovered && !remFormOpen) renderCal(); }, 15000);

// форма нового нагадування
function pad2(n) { return String(n).padStart(2, '0'); }
function localInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function remTime() {
  if (remPick === 'tomorrow') { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); }
  if (remPick === 'custom') { const v = $('#remAt').value; return v ? new Date(v).getTime() : NaN; }
  return Date.now() + Number(remPick) * 60000;
}
function renderRemPick() {
  $$('#remQuick [data-min]').forEach(b => b.classList.toggle('sel', String(b.dataset.min) === String(remPick)));
  $('#remAt').classList.toggle('sel', remPick === 'custom');
}
function openRemForm() {
  remFormOpen = true;
  remPick = 15;
  $('#remText').value = '';
  $('#remAt').value = localInput(Date.now() + 60 * 60000);
  $('#remErr').textContent = '';
  renderRemPick();
  $('#calForm').classList.remove('hidden');
  island.classList.add('rem-open');
  myland.setFocus(true);
  setTimeout(() => $('#remText').focus(), 60);
}
function closeRemForm() {
  if (!remFormOpen) return;
  remFormOpen = false;
  $('#calForm').classList.add('hidden');
  island.classList.remove('rem-open');
  myland.setFocus(false);
  if (!pointerInside) { hovered = false; tab = 'home'; setMode(); }
}
async function saveReminder() {
  const text = $('#remText').value.trim();
  const at = remTime();
  if (!text) { $('#remErr').textContent = t('Напишіть, про що нагадати'); $('#remText').focus(); return; }
  if (!Number.isFinite(at)) { $('#remErr').textContent = t('Вкажіть час'); return; }
  const r = await myland.calAddReminder(text, at);
  if (!r || !r.ok) { $('#remErr').textContent = (r && r.error) || t('Помилка'); return; }
  closeRemForm();
}
$('#calAdd').addEventListener('click', e => { e.stopPropagation(); remFormOpen ? closeRemForm() : openRemForm(); });
$('#calForm').addEventListener('click', e => e.stopPropagation());
$$('#remQuick [data-min]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); remPick = b.dataset.min; renderRemPick(); }));
$('#remAt').addEventListener('input', () => { remPick = 'custom'; renderRemPick(); });
$('#remAt').addEventListener('focus', () => { remPick = 'custom'; renderRemPick(); });
$('#remCancel').addEventListener('click', e => { e.stopPropagation(); closeRemForm(); });
$('#remSave').addEventListener('click', e => { e.stopPropagation(); saveReminder(); });
$('#remText').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); saveReminder(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeRemForm(); }
});
window.addEventListener('blur', () => { if (remFormOpen) closeRemForm(); });

// нагадування про подію
let calAlertNow = null;
myland.on('cal:alert', o => {
  calAlertNow = o;
  const d = new Date(o.start);
  $('.te-mon').textContent = monFmt.format(d).replace('.', '').toUpperCase();
  $('.te-day').textContent = d.getDate();
  $('.te-cal').style.setProperty('--c', o.color || '#ef4444');
  $('.te-title').textContent = (o.reminder ? '⏰ ' : '') + (o.title || t('Подія'));
  const sub = [];
  if (o.reminder) sub.push(t('Нагадування'));
  else if (o.kind === 'soon') sub.push(t('Через {t}', { t: untilText(o.start) }));
  else sub.push(t('Починається зараз'));
  if (!o.reminder) sub.push(calWhen(o));
  if (o.location && !/^https?:\/\//i.test(o.location)) sub.push(o.location);
  $('.te-sub').textContent = sub.join(' · ');
  $('#teJoin').classList.toggle('hidden', !o.join);
  if (typeof call !== 'undefined' && call) return;
  showToast('event', o.kind === 'soon' ? 30000 : 60000);
});
$('#teJoin').addEventListener('click', e => { e.stopPropagation(); if (calAlertNow && calAlertNow.join) myland.calOpen(calAlertNow.join); closeSticky(); });
$('#teSnooze').addEventListener('click', e => { e.stopPropagation(); if (calAlertNow) myland.calSnooze(calAlertNow.key, 5); closeSticky(); });
$('#teClose').addEventListener('click', e => { e.stopPropagation(); closeSticky(); });

// ───────── Завантаження ─────────
let downloads = [];
const dlSeen = new Set();
let dlDoneNow = null;
function fmtSize(b) {
  const u = [t('Б'), t('КБ'), t('МБ'), t('ГБ')];
  let i = 0; b = Number(b) || 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return (i ? b.toLocaleString(I18N.locale(), { maximumFractionDigits: b < 10 ? 1 : 0 }) : b) + ' ' + u[i];
}
// відсоток (якщо браузер повідомив розмір), розмір, швидкість, час до завершення
const dlPct = d => d.total > 0 ? Math.min(100, Math.floor(d.size / d.total * 100)) : null;
function dlEta(d) {
  if (!(d.total > 0) || !(d.speed > 1024)) return '';
  const s = Math.max(0, Math.round((d.total - d.size) / d.speed));
  if (s < 60) return t('{n} с', { n: s });
  const m = Math.floor(s / 60);
  return m < 60 ? t('{n} хв', { n: m }) : t('{h} год {m} хв', { h: Math.floor(m / 60), m: m % 60 });
}
function dlLine(d) {
  const parts = [d.total > 0 ? `${fmtSize(d.size)} / ${fmtSize(d.total)}` : fmtSize(d.size)];
  if (d.speed > 1024) parts.push(fmtSize(d.speed) + t('/с'));
  const eta = dlEta(d);
  if (eta) parts.push(t('ще {t}', { t: eta }));
  return parts.join(' · ');
}
// прогрес-смужка: визначена, коли відомий розмір, інакше «біжуча»
function setDlBar(bar, d) {
  const p = d ? dlPct(d) : null;
  bar.classList.toggle('det', p != null);
  bar.querySelector('i').style.width = p != null ? p + '%' : '';
}
// секція «Завантажується» вгорі історії сповіщень
function renderDlSection() {
  const box = $('#nDl');
  box.classList.toggle('hidden', !downloads.length);
  box.innerHTML = '';
  if (!downloads.length) return;
  const h = document.createElement('div');
  h.className = 'n-day';
  h.textContent = t('Завантажується');
  box.appendChild(h);
  for (const d of downloads) {
    const el = document.createElement('div');
    el.className = 'n-item dl-item';
    const p = dlPct(d);
    el.innerHTML = `<div class="ni-icon dl-ic"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12M7 11l5 5 5-5M5 20h14"/></svg></div>
      <div class="ni-body"><div class="ni-head"><span class="ni-title"></span><span class="dl-pct"></span></div>
      <div class="td-bar dl-bar"><i></i></div><div class="ni-text dl-sub"></div></div>`;
    el.querySelector('.ni-title').textContent = d.name || t('Завантаження…');
    el.querySelector('.dl-pct').textContent = p != null ? p + '%' : '';
    el.querySelector('.dl-sub').textContent = dlLine(d) + (d.browser ? ' · ' + d.browser : '');
    setDlBar(el.querySelector('.dl-bar'), d);
    box.appendChild(el);
  }
}
function renderDlToast() {
  if (toast !== 'dl') return;
  const d = downloads[0];
  if (!d) return;
  const p = dlPct(d);
  $('.td-title').textContent = (p != null ? p + '% · ' : '') + (d.name || t('Завантаження…'));
  $('.td-sub').textContent = (downloads.length > 1 ? t('Ще {n} · ', { n: downloads.length - 1 }) : '') + dlLine(d);
  setDlBar($('#tDl .td-bar'), d);
}
myland.on('dl:state', list => {
  downloads = Array.isArray(list) ? list : [];
  const chip = $('.c-dl');
  chip.classList.toggle('hidden', !downloads.length);
  if (downloads.length) {
    const total = downloads.reduce((a, d) => a + (d.size || 0), 0);
    const p0 = downloads.length === 1 ? dlPct(downloads[0]) : null;
    $('.c-dl-t').textContent = p0 != null ? p0 + '%' : (downloads.length > 1 ? downloads.length + ' · ' : '') + fmtSize(total);
    chip.style.setProperty('--p', p0 != null ? p0 + '%' : '0%');
    chip.classList.toggle('det', p0 != null);
    chip.title = downloads.map(d => `${d.name || t('Завантаження…')} — ${dlLine(d)}`).join('\n');
  }
  // нове завантаження — коротко показуємо
  const fresh = downloads.find(d => !dlSeen.has(d.id));
  downloads.forEach(d => dlSeen.add(d.id));
  if (fresh && canToast()) {
    $('#tDl').classList.remove('done');
    $('.td-icon').classList.remove('has-img');
    $('#tdOpen').classList.add('hidden');
    $('#tdShow').classList.add('hidden');
    showToast('dl', 3500);
  }
  renderDlToast();
  if (tab === 'notifs') renderDlSection();
  refreshCompact();
});
myland.on('dl:done', d => {
  dlDoneNow = d;
  $('#tDl').classList.add('done');
  const img = $('.td-icon img');
  if (d.icon) { img.src = d.icon; $('.td-icon').classList.add('has-img'); }
  else { img.removeAttribute('src'); $('.td-icon').classList.remove('has-img'); }
  $('.td-title').textContent = d.name;
  $('.td-sub').textContent = t('Завантажено') + ' · ' + fmtSize(d.size);
  $('#tdOpen').classList.remove('hidden');
  $('#tdShow').classList.remove('hidden');
  if (hovered || (typeof call !== 'undefined' && call) || toast === 'event' || toast === 'update') return;
  showToast('dldone', 8000);
});
$('#tdOpen').addEventListener('click', e => { e.stopPropagation(); if (dlDoneNow) myland.dlOpen(dlDoneNow.id); closeSticky(); });
$('#tdShow').addEventListener('click', e => { e.stopPropagation(); if (dlDoneNow) myland.dlShow(dlDoneNow.id); closeSticky(); });
$('#tdClose').addEventListener('click', e => { e.stopPropagation(); closeSticky(); });

myland.on('state:platform', p => {
  if (p.platform !== 'win32') $$('.lang-badge').forEach(b => b.classList.add('hidden'));
});

// ───────── Повітряна тривога ─────────
let alarm = { enabled: false, active: false, places: [] };
function alarmDur(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 1) return t('щойно');
  if (m < 60) return t('{n} хв', { n: m });
  if (m >= 48 * 60) return t('{n} дн', { n: Math.floor(m / 1440) });
  return t('{h} год {m} хв', { h: Math.floor(m / 60), m: m % 60 });
}
const alarmWhat = w => (w.yellow ? t('Жовтий рівень') : w.partial ? t('Тривога частково') : t('Тривога'));
const shortPlace = n => n.replace(/ (область|район|region|oblast|district)$/i, '');
const alarmWatch = key => (alarm.watch || []).find(w => w.key === key);
function renderAlarm() {
  const active = alarm.enabled ? (alarm.watch || []).filter(w => w.active) : [];     // своє місце — перше
  const w = active[0], own = !!(w && w.main);
  // світіння — лише для свого місця й цілого району: в окремих громадах тривога буває місяцями
  island.classList.toggle('alarm', own && w.wide && alarm.glow !== false);
  island.classList.toggle('alarm-partial', own && w.partial);
  island.classList.toggle('alarm-yellow', own && w.yellow);
  const chip = $('.c-alarm'), line = $('#eAlarm');
  for (const el of [chip, line]) { el.classList.toggle('hidden', !w); el.classList.toggle('yellow', !!(w && w.yellow)); }
  chip.classList.toggle('partial', !!w && (w.partial || !own));
  if (w) {
    const d = alarmDur(Date.now() - (w.startedAt || Date.now())), more = active.length > 1 ? ` +${active.length - 1}` : '';
    const title = active.map(x => `${alarmWhat(x)}: ${x.name}` + (x.partial && x.places.length ? ` — ${x.places.join(', ')}` : '')).join('\n') +
      (alarm.stale ? '\n' + t('немає зв\'язку з сервісом') : '');
    $('.c-alarm-t').textContent = (own ? '' : shortPlace(w.name) + ' · ') + d + more;
    line.querySelector('span').textContent = `${own ? alarmWhat(w) : shortPlace(w.name)} · ${d}${more}`;
    chip.title = line.title = title;
  }
  refreshCompact();
}
setInterval(() => { if ((alarm.watch || []).some(w => w.active)) renderAlarm(); if (tab === 'map') renderMap(); }, 20000);
myland.on('alert:state', p => { alarm = { places: [], ...(p || {}) }; renderAlarm(); if (tab === 'map') renderMap(); });

// короткий сигнал: тривога — два тони, що чергуються; жовтий рівень — два м'які; відбій — висхідний акорд
let audioCtx = null;
function alarmSound(kind) {
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime + 0.05;
    const notes = { red: [880, 660, 880, 660, 880, 660], yellow: [587, 494], end: [523, 659, 784] }[kind];
    const len = { red: 0.3, yellow: 0.4, end: 0.24 }[kind], vol = kind === 'yellow' ? 0.12 : 0.2;
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      const t0 = now + i * len;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + len - 0.02);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0); o.stop(t0 + len);
    });
  } catch {}
}

// Сповіщення про тривогу не губиться: якщо острівець розгорнутий, дзвонить телефон чи показано тривогу
// для іншого місця, воно чекає в черзі (не більше одного на місце). var — setMode бачить змінні ще до цього блоку.
var alarmPending = [], alarmShown = null;
function flushAlarm() {
  if (!alarmPending || !alarmPending.length || hovered || isRinging() || toast === 'alarm') return false;
  alarmPending.sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0));
  while (alarmPending.length) {
    const ev = alarmPending.shift(), w = alarmWatch(ev.key);
    // поки чекали, усе могло змінитися: інша область, тривога скінчилася, відбій давно неактуальний
    if (!w || (ev.type === 'start' ? !w.active : w.wide || Date.now() - ev.at > 15 * 60000)) continue;
    showAlarmToast(ev);
    return true;
  }
  return false;
}
function showAlarmToast(ev) {
  alarmShown = ev;
  const start = ev.type === 'start', r = ev.regionName, places = (ev.places || []).join(', ');
  $('#tAlarm').classList.toggle('end', !start);
  $('#tAlarm').classList.toggle('yellow', start && !!ev.yellow);
  $('.ta-title').textContent = !start ? t('Відбій тривоги: {r}', { r })
    : ev.yellow ? t('Жовтий рівень: {r}', { r })
    : ev.partial ? t('Тривога частково: {r}', { r }) : t('Повітряна тривога: {r}', { r });
  $('.ta-sub').textContent = start
    ? (places || (ev.yellow ? t('Попередня загроза, стежте за оголошеннями') : t('Пройдіть в укриття')))
      + (Date.now() - ev.at > 60000 ? ' · ' + alarmDur(Date.now() - ev.at) : '')
    : (places ? t('Ще триває: {p}', { p: places }) : t('Тривала {d}', { d: alarmDur(ev.durationMs || 0) }));
  $('.ta-sub').title = $('.ta-sub').textContent;
  showToast('alarm', start ? 15000 : 8000);
}
myland.on('alert:event', e => {
  const ev = { ...e, at: Date.now() };
  if (ev.sound) alarmSound(ev.type !== 'start' ? 'end' : ev.yellow ? 'yellow' : 'red');
  alarmPending = alarmPending.filter(x => x.key !== ev.key);
  const other = toast === 'alarm' && alarmShown && alarmShown.key !== ev.key;      // на екрані тривога іншого місця
  if (hovered || isRinging() || (other && !(ev.main && !alarmShown.main))) { alarmPending.push(ev); return; }
  if (other) alarmPending.unshift(alarmShown);                                     // своя важливіша, та інша повернеться
  showAlarmToast(ev);
});
$('#taClose').addEventListener('click', e => { e.stopPropagation(); closeSticky(); });

// ───────── Карта тривог ─────────
const UA_MAP = window.ATOLL_UA_MAP;
const mapPaths = {};
let mapNames = {}, mapSel = '';
myland.alertInfo().then(i => {
  mapNames = Object.fromEntries(((i && i.regions) || []).map(r => [r.id, r.name]));
  if (tab === 'map') renderMap();
});
function buildMap() {
  const el = (n, cls) => { const e = document.createElementNS('http://www.w3.org/2000/svg', n); if (cls) e.setAttribute('class', cls); return e; };
  const svg = el('svg');
  svg.setAttribute('viewBox', `0 0 ${UA_MAP.w} ${UA_MAP.h}`);
  const add = (cls, d) => { const p = el('path', cls); if (d) p.setAttribute('d', d); p.setAttribute('fill-rule', 'evenodd'); svg.appendChild(p); return p; };
  for (const [uid, d] of UA_MAP.regions) {           // основа: колір спокою, наведення й кліки
    mapPaths[uid] = add('map-r', d);
    mapPaths[uid].addEventListener('click', e => { e.stopPropagation(); mapSel = uid; renderMap(); });
  }
  mapPaths.areas = svg.appendChild(el('g', 'map-areas'));                // території під тривогою
  add('map-raions', Object.values(UA_MAP.raions).join(''));
  add('map-oblasts', UA_MAP.regions.map(r => r[1]).join(''));
  // контури поверх усіх областей, інакше їх перекривають сусіди
  for (const k of ['extra', 'mine', 'sel']) svg.appendChild(mapPaths[k] = el('path', 'map-line ' + k));
  $('#mapBox').appendChild(svg);
}
// відтінок за тривалістю: що давніша тривога, то темніший
function areaClass(since, yellow) {
  if (yellow) return 'map-a yellow';
  const h = Math.floor((Date.now() - since) / 3600000);
  return 'map-a h' + (h >= 8 ? 8 : Math.max(0, Math.min(4, h)));
}
// контури району чи громади за назвою з alerts.in.ua
function areaShape(uid, it) {
  const norm = x => x.replace(/ (район|територіальна громада)$/, '').replace(/[’ʼ`]/g, "'");
  const k = `${uid}|${norm(it.name)}`;
  if (it.type === 'raion') return UA_MAP.raions[k];
  if (it.type !== 'hromada') return '';
  return UA_MAP.hromadas[k] || UA_MAP.hromadas[`${k}|${norm(it.raion)}`]
    || Object.keys(UA_MAP.hromadas).filter(x => x.startsWith(k + '|')).map(x => UA_MAP.hromadas[x]).join('');   // район невідомий
}
// контур місця, за яким стежимо: району або всієї області
function placeShape(p) {
  return (p.raion && UA_MAP.raions[`${p.region}|${p.raion}`]) || (UA_MAP.regions.find(r => r[0] === p.region) || [])[1] || '';
}
function drawAreas(uid, d, a) {
  const put = (shape, cls) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', shape); p.setAttribute('class', cls); p.setAttribute('fill-rule', 'evenodd');
    mapPaths.areas.appendChild(p);
  };
  // від більшого до меншого: громада поверх свого району
  let drawn = 0;
  for (const type of ['oblast', 'raion', 'hromada']) {
    for (const it of a.items.filter(x => x.type === type)) {
      const shape = type === 'oblast' ? d : areaShape(uid, it);
      if (shape) { put(shape, areaClass(it.since, it.yellow)); drawn++; }
    }
  }
  if (!drawn) put(d, areaClass(a.since, a.yellow) + ' guess');   // назву не впізнали — краще позначити всю область, ніж промовчати
}
function renderMap() {
  if (!mapPaths.mine) buildMap();
  const st = alarm.map || {}, mine = alarm.region || '';
  mapPaths.areas.textContent = '';
  for (const [uid, d] of UA_MAP.regions) {
    if (st[uid]) drawAreas(uid, d, st[uid]);
    if (uid === mine) mapPaths.mine.setAttribute('d', placeShape(alarm) || d);
    if (uid === mapSel) mapPaths.sel.setAttribute('d', d);
  }
  mapPaths.extra.setAttribute('d', (alarm.watch || []).filter(w => !w.main).map(placeShape).join(''));
  if (!mine) mapPaths.mine.removeAttribute('d');
  if (!mapSel || (mapSel === mine && !alarm.raion)) mapPaths.sel.removeAttribute('d');
  $('#mapBox').classList.toggle('old', !!(alarm.stale && alarm.map));

  const uid = mapSel || mine;
  const own = alarm.enabled && uid === mine;              // своя область; якщо вибрано район — показуємо його
  const raion = own && alarm.raion && !mapSel;
  const extra = alarm.enabled && (alarm.watch || []).find(w => !w.main && w.region === uid && !w.raion);
  let state;
  if (!alarm.available) state = t('Тимчасово недоступно');
  else if (!uid) state = t('Карта оживе, коли ви ввімкнете стеження');
  else if (!alarm.enabled) state = t('Стеження вимкнено');
  else if (!alarm.map) state = alarm.stale ? t('немає зв\'язку з сервісом') : t('Перевірка…');
  else {
    const me = (alarm.watch || [])[0];
    const a = raion ? me && me.active && { part: me.partial, yellow: me.yellow, since: me.startedAt } : st[uid];
    state = !a ? t('Тривоги немає') : a.part ? (raion ? t('Тривога частково') : t('Тривога в частині області')) : t('Повітряна тривога');
    if (a && a.yellow) state += ' · ' + t('жовтий рівень');
    if (a) state += ' · ' + t('триває {d}', { d: alarmDur(Date.now() - a.since) });
    if (own) state += ' · ' + (raion ? t('ваш район') : t('ваша область'));
    if (alarm.stale) state += ' · ' + t('немає зв\'язку з сервісом');
  }
  $('#mapName').textContent = raion ? alarm.regionName : uid ? mapNames[uid] || '' : t('Виберіть свою область на карті');
  $('#mapState').textContent = state;
  $('#mapWatch').classList.toggle('hidden', !uid || own || !alarm.available);
  $('#mapWatch').textContent = alarm.enabled && mine ? t('Зробити своєю') : t('Стежити');
  const add = $('#mapAdd');
  add.classList.toggle('hidden', !uid || own || !alarm.enabled || !alarm.available || (!extra && !alarm.canAdd));
  add.textContent = extra ? t('Не стежити') : t('Додати');
  add.title = extra ? '' : t('Стежити й за цією областю');
}
$('#mapBtn').addEventListener('click', e => { e.stopPropagation(); setTab('map'); });
$('#eAlarm').addEventListener('click', e => { e.stopPropagation(); setTab('map'); });
$('#mapBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });
$('#mapWatch').addEventListener('click', e => {
  e.stopPropagation();
  myland.setSettings({ alert: { region: mapSel || alarm.region, enabled: true, ...(mapSel && mapSel !== alarm.region ? { raion: '' } : {}) } });
});
$('#mapAdd').addEventListener('click', e => {
  e.stopPropagation();
  const list = alarm.watch.filter(w => !w.main).map(w => ({ region: w.region, raion: w.raion, sound: w.sound }));
  const rest = list.filter(w => w.region !== mapSel || w.raion);
  myland.setSettings({ alert: { extra: rest.length < list.length ? rest : [...list, { region: mapSel, raion: '', sound: false }] } });
});

// ───────── Історія буфера обміну ─────────
let clip = { enabled: false, items: [] };
const ICON_PIN = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/></svg>';
const ICON_CLIP_EMPTY = '<svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><rect x="9" y="2.5" width="6" height="4" rx="1.2"/></svg>';
function renderClip() {
  const box = $('#clipList');
  box.innerHTML = '';
  if (!clip.items.length) {
    box.innerHTML = `<div class="n-empty">${ICON_CLIP_EMPTY}<div></div></div>`;
    box.querySelector('.n-empty div').textContent = t('Скопійований текст з\'явиться тут');
    return;
  }
  for (const it of clip.items) {
    const el = document.createElement('div');
    el.className = 'n-item clip-item' + (it.pinned ? ' pinned' : '');
    el.innerHTML = `<div class="ni-text"><div class="ni-head"><span class="ni-app"></span><span class="ni-time"></span></div><div class="clip-text"></div></div>
      <div class="ni-actions"><button class="cp-pin">${ICON_PIN}</button><button class="cp-del">${ICON_X}</button></div>`;
    const head = el.querySelector('.ni-app');
    head.textContent = [it.pinned ? t('Закріплено') : '', it.len > 300 ? t('{n} символів', { n: it.len.toLocaleString(I18N.locale()) }) : ''].filter(Boolean).join(' · ');
    el.querySelector('.ni-time').textContent = relTime(it.at);
    el.querySelector('.clip-text').textContent = it.text + (it.len > it.text.length ? '…' : '');
    el.title = t('Натисніть, щоб скопіювати');
    const pin = el.querySelector('.cp-pin');
    pin.title = it.pinned ? t('Відкріпити') : t('Закріпити');
    pin.addEventListener('click', e => { e.stopPropagation(); myland.clipPin(it.id); });
    const del = el.querySelector('.cp-del');
    del.title = t('Видалити');
    del.addEventListener('click', e => { e.stopPropagation(); myland.clipDelete(it.id); });
    el.addEventListener('click', e => {
      e.stopPropagation();
      myland.clipCopy(it.id);
      el.classList.add('copied');
      head.textContent = t('Скопійовано');
    });
    box.appendChild(el);
  }
}
myland.on('clip:state', p => {
  clip = { enabled: false, items: [], ...(p || {}) };
  $('#clipBtn').classList.toggle('hidden', !clip.enabled);
  if (tab === 'clip') { if (!clip.enabled) setTab('home'); else renderClip(); }
});
$('#clipBtn').addEventListener('click', e => { e.stopPropagation(); setTab('clip'); });
$('#clipBack').addEventListener('click', e => { e.stopPropagation(); setTab('home'); });
$('#clipClear').addEventListener('click', e => {
  e.stopPropagation();
  const b = e.currentTarget;
  if (b.dataset.confirm !== '1') {            // друге натискання — підтвердження
    b.dataset.confirm = '1';
    b.textContent = t('Точно очистити?');
    setTimeout(() => { b.dataset.confirm = ''; b.textContent = t('Очистити'); }, 2500);
    return;
  }
  b.dataset.confirm = '';
  b.textContent = t('Очистити');
  myland.clipClear();
});

setMode();
myland.ready();
