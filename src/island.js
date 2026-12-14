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

let tab = 'home';             // вкладка розгорнутого вигляду: home | notifs

function currentSize(mode) {
  if (mode === 'call') return { w: 440, h: 84 };
  if (mode === 'expanded') {
    if (tab === 'notifs') return { w: 500, h: 400 };
    if (tab === 'apps') return { w: 500, h: appsHeight() };
    return { w: 500, h: 190 };
  }
  if (mode === 'toast') return toast === 'update' ? { w: 470, h: 80 } : toast === 'notif' ? { w: 410, h: 80 } : { w: 340, h: 54 };
  return { w: 250, h: 38 };
}

function setMode() {
  const ringing = typeof call !== 'undefined' && call && call.status === 'ringing' && call.direction === 'in';
  const mode = ringing ? 'call' : hovered ? 'expanded' : (toast ? 'toast' : 'compact');
  island.classList.remove('compact', 'toast', 'expanded', 'call');
  island.classList.add(mode);
  island.classList.toggle('tab-notifs', tab === 'notifs');
  island.classList.toggle('tab-apps', tab === 'apps');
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

function setTab(which) {
  tab = which;
  if (which === 'notifs') {
    renderNotifList();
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
  if (!inside && composeKey) return;          // набираємо відповідь — не згортаємось
  // сповіщення про оновлення не розгортаємо при наведенні — щоб можна було натиснути його кнопки
  if (toast === 'update') {
    clearTimeout(toastTimer);
    if (!inside) toastTimer = setTimeout(() => { toast = null; setMode(); }, 5000);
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
const pad = n => String(n).padStart(2, '0');

function tickClock() {
  const d = new Date();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  $('.c-time').textContent = hm;
  $('.e-time').firstChild.nodeValue = hm;
  $('.e-sec').textContent = ':' + pad(d.getSeconds());
  const ds = dateFmt.format(d);
  $('.e-date').textContent = ds.charAt(0).toUpperCase() + ds.slice(1);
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
  if (l.changed && !hovered && toast !== 'notif') showToast('lang', 1500);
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
  if (lastTrackKey !== undefined && key && key !== lastTrackKey && playing && !hovered && toast !== 'lang' && toast !== 'notif') {
    showToast('track', 3000);
  }
  lastTrackKey = key;
  tickProgress();
  updatePalette();
  renderVolume();
});

function tickProgress() {
  const wrap = $('.e-progress');
  const has = media.ok && media.duration > 0;
  wrap.classList.toggle('hidden-bar', !has);
  if (!has) return;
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
  if (!w || !w.ok) {
    $('.c-wicon').textContent = '🌡️';
    $('.c-temp').textContent = '--°';
    $('.e-wicon').textContent = '🌡️';
    $('.e-temp').textContent = '--°';
    $('.e-wdesc').textContent = t('Немає даних');
    $('.e-wmore').textContent = w && w.city ? w.city : '';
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
});

// ───────── Теми ─────────
const { THEMES } = window.MYLAND_THEMES;
let themeCfg = { theme: 'classic', accent: null, opacity: 100, musicStyle: 'full' };
let currentTheme = THEMES[0];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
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
  setVar('--eq-speed', mood ? mood.eq : '1s');
  setVar('--pulse', mood ? mood.pulse : '1.8s');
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
  if (toast !== 'notif') showNextNotif();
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
  $('.c-bell-n').textContent = unread > 99 ? '99+' : unread;
  $('.c-bell').classList.toggle('hidden', unread === 0);
  $('.bell-n').textContent = unread > 99 ? '99+' : unread;
  $('.bell-n').classList.toggle('hidden', unread === 0);
  if (tab === 'notifs') renderNotifList();
});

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
    const el = document.createElement('div');
    el.className = 'n-item' + (n.read ? '' : ' unread');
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
        <button class="ni-mute" title="${t('Не показувати від цієї програми')}">${ICON_MUTE}</button>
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
    el.querySelector('.ni-mute').addEventListener('click', e => {
      e.stopPropagation();
      myland.notifMute(n.appKey);
    });
    list.appendChild(el);
  }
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
const prefs = { volTarget: 'app', capsIndicator: true };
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
  if (c.changed && prefs.capsIndicator && !hovered && toast !== 'notif' && !(typeof call !== 'undefined' && call)) {
    $('.t-code').textContent = '⇪';
    $('.t-name').textContent = capsState ? t('Caps Lock увімкнено') : t('Caps Lock вимкнено');
    showToast('caps', 1300);
  }
});
myland.on('state:prefs', p => {
  Object.assign(prefs, p || {});
  renderCaps();
  renderVolume();
});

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

myland.on('state:platform', p => {
  if (p.platform !== 'win32') $$('.lang-badge').forEach(b => b.classList.add('hidden'));
});

setMode();
myland.ready();
