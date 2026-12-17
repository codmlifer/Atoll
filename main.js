'use strict';
const { app, BrowserWindow, screen, ipcMain, Tray, Menu, nativeImage, net, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { THEMES, MUSIC_STYLES } = require('./src/themes.js');
require('./src/i18n-data.js');
const I18N = require('./src/i18n.js');
const t = I18N.t;
const tgApi = require('./tg.js');
const updater = require('./updater.js');
const Cal = require('./calendar.js');
const Downloads = require('./downloads.js');

// Дані користувача лишаються в старій папці MyLand (налаштування, історія, сесія Telegram)
app.setPath('userData', path.join(app.getPath('appData'), 'MyLand'));

const IS_WIN = process.platform === 'win32';
// Вікно трохи більше за розгорнутий острівець — прозорі ділянки пропускають кліки крізь себе
const BASE_W = 540;
const BASE_H = 440;   // з запасом під панель історії сповіщень (500×400)
const zoom = () => (settings.tuning.scale || 100) / 100;
const winW = () => Math.round(BASE_W * zoom());
const winH = () => Math.round(BASE_H * zoom());

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
if (IS_WIN) app.setAppUserModelId('ua.atoll.app');

// ───────────────────────── Налаштування ─────────────────────────
const DEFAULTS = {
  displayId: null,          // null = основний монітор
  displayKey: null,         // «відбиток» обраного монітора: id у Windows змінюється після перезавантаження/сну
  alwaysOnTop: true,
  offsetY: 6,
  autoStart: false,
  favorites: [],            // обрані програми: { id, name, kind: 'path'|'app', target, iconFrom? }
  runKeyMigrated: false,
  theme: 'classic',
  accent: null,             // null = колір акценту з теми
  opacity: 100,             // непрозорість фону острівця, %
  musicStyle: 'full',       // off | colors | full
  coverOnline: true,        // шукати обкладинку в інтернеті, якщо плеєр її не передає
  volTarget: 'app',         // регулятор гучності: app — програма, що грає; master — уся система
  capsIndicator: true,      // показувати Caps Lock
  eqReactive: true,         // еквалайзер реагує на справжній звук
  eqStyle: 'bars',          // bars | spectrum | wave | dots | pulse
  updatePin: null,          // закріплена версія після відкату: автооновлення не ставить новішу
  lyrics: { enabled: true, compact: true },                 // текст пісні; рядок у згорнутому острівці
  shots: { enabled: true, folder: '' },                     // скріншоти з буфера обміну; '' — «Зображення\Screenshots»
  privacy: { enabled: true, toast: true },                  // індикатор мікрофона й камери
  bluetooth: { enabled: true, toast: true, lowAt: 15 },     // підключення пристроїв і низький заряд
  osd: { volume: true, brightness: true, hideNative: false }, // своє табло гучності/яскравості
  fx: { enabled: true, base: 'UAH', list: ['USD', 'EUR', 'PLN'], compact: 'USD' }, // курси НБУ
  uiLang: 'uk',             // uk | ru | en
  tuning: {                 // тонкі налаштування
    hoverDelay: 80,         // мс до розгортання при наведенні
    collapseDelay: 350,     // мс до згортання
    animSpeed: 100,         // % швидкості анімацій (більше — швидше)
    scale: 100,             // % розміру острівця
    notifPoll: 150,         // мс між перевірками сповіщень
    langPoll: 250,          // мс між перевірками розкладки
    weatherMin: 15          // хв між оновленнями погоди
  },
  notifications: {
    enabled: true,            // перехоплювати сповіщення Windows
    removeFromWindows: true,  // прибирати їх із центру сповіщень Windows
    duration: 6,              // секунд показу в острівці
    mutedApps: [],            // програми, які острівець ігнорує
    tgGroup: true,            // об'єднувати повідомлення з одного чату Telegram
    tgHintDismissed: false,   // приховано підказку про налаштування Telegram
    tgApiGroups: true,        // прямий міст: показувати групи
    tgApiChannels: false,     // прямий міст: показувати канали
    tgApiRespectMute: true,   // прямий міст: не показувати чати, вимкнені в Telegram
    groupByApp: false,        // історія: групувати за програмою
    compactCounter: true      // лічильник непрочитаних у згорнутому острівці
  },
  calendar: {
    feeds: [],                // підписки iCal: { id, name, url, color, enabled }
    leadMin: 10,              // за скільки хвилин нагадувати про подію
    compactNext: true,        // показувати найближчу подію в згорнутому острівці
    compactWindow: 60         // …якщо до неї не більше N хвилин
  },
  downloads: {
    enabled: true,            // стежити за завантаженнями браузерів
    folders: [],              // порожньо — системна папка «Завантаження»
    history: true             // додавати завершені в історію сповіщень
  },
  city: { name: 'Київ', country: 'Україна', admin: '', lat: 50.4501, lon: 30.5234 }
};
let settings = { ...DEFAULTS };
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    settings = {
      ...DEFAULTS, ...saved,
      notifications: { ...DEFAULTS.notifications, ...(saved.notifications || {}) },
      tuning: { ...DEFAULTS.tuning, ...(saved.tuning || {}) },
      calendar: { ...DEFAULTS.calendar, ...(saved.calendar || {}) },
      downloads: { ...DEFAULTS.downloads, ...(saved.downloads || {}) },
      lyrics: { ...DEFAULTS.lyrics, ...(saved.lyrics || {}) },
      shots: { ...DEFAULTS.shots, ...(saved.shots || {}) },
      privacy: { ...DEFAULTS.privacy, ...(saved.privacy || {}) },
      bluetooth: { ...DEFAULTS.bluetooth, ...(saved.bluetooth || {}) },
      osd: { ...DEFAULTS.osd, ...(saved.osd || {}) },
      fx: { ...DEFAULTS.fx, ...(saved.fx || {}) }
    };
  } catch {
    settings = { ...DEFAULTS };
  }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (e) {
    console.error('Не вдалося зберегти налаштування:', e);
  }
}

// ───────────────────────── Монітори ─────────────────────────
function displayList() {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    index: i + 1,
    label: d.label || t('Монітор {n}', { n: i + 1 }),
    primary: d.id === primaryId,
    bounds: d.bounds,
    size: { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) },
    scaleFactor: d.scaleFactor
  }));
}
// Windows видає моніторам нові id після перезавантаження, сну чи перепідключення,
// тому разом з id зберігаємо назву, роздільність, масштаб і положення монітора.
function displayKeyOf(d) {
  return {
    label: d.label || '',
    w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor),
    x: d.bounds.x, y: d.bounds.y, scale: d.scaleFactor,
    primary: d.id === screen.getPrimaryDisplay().id
  };
}
function findSavedDisplay() {
  const all = screen.getAllDisplays();
  if (settings.displayId == null && !settings.displayKey) return null;
  const k = settings.displayKey;
  if (!k) return all.find(d => d.id === settings.displayId) || null;
  // Бали схожості: точний id найнадійніший у межах сеансу, далі — назва й роздільність
  let best = null, bestScore = 0;
  for (const d of all) {
    const c = displayKeyOf(d);
    let sc = 0;
    if (d.id === settings.displayId) sc += 3;
    if (k.label && c.label === k.label) sc += 4;
    if (c.w === k.w && c.h === k.h) sc += 2;
    if (c.x === k.x && c.y === k.y) sc += 2;
    if (c.scale === k.scale) sc += 1;
    if (c.primary === k.primary) sc += 1;
    if (sc > bestScore) { best = d; bestScore = sc; }
  }
  // Мінімум: назва, або роздільність + положення, або той самий id
  return bestScore >= 3 ? best : null;
}
let lastDisplayLog = '';
function targetDisplay() {
  const d = findSavedDisplay();
  if (d && (d.id !== settings.displayId || !settings.displayKey)) {
    // Той самий монітор отримав новий id — тихо оновлюємо збережене значення
    settings.displayId = d.id;
    settings.displayKey = displayKeyOf(d);
    saveSettings();
  }
  const res = d || screen.getPrimaryDisplay();
  const msg = d ? `монітор: ${res.label || res.id}` : (settings.displayKey ? 'обраний монітор не підключено — тимчасово основний' : 'монітор: основний');
  if (msg !== lastDisplayLog) { lastDisplayLog = msg; try { log(msg); } catch {} }
  return res;
}

// ───────────────────────── Лог ─────────────────────────
const logFile = () => path.join(app.getPath('userData'), 'myland.log');
function log(...a) {
  console.log('[myland]', ...a);
  try { fs.appendFileSync(logFile(), `${new Date().toISOString()} ${a.join(' ')}\n`); } catch {}
}
function trimLog() {
  try { if (fs.statSync(logFile()).size > 1024 * 1024) fs.writeFileSync(logFile(), ''); } catch {}
}

// ───────────────────────── Вікно острівця ─────────────────────────
let islandWin = null;
let settingsWin = null;
let tray = null;
let topmostTimer = null;

function placeIsland() {
  if (!islandWin || islandWin.isDestroyed()) return;
  const d = targetDisplay();
  const b = {
    x: Math.round(d.bounds.x + (d.bounds.width - winW()) / 2),
    y: d.bounds.y + Number(settings.offsetY || 0),
    width: winW(),
    height: winH()
  };
  // Подвійний setBounds — обхід бага Windows при переході між моніторами з різним DPI
  islandWin.setBounds(b);
  islandWin.setBounds(b);
}

function applyOnTop() {
  if (!islandWin) return;
  clearInterval(topmostTimer);
  if (settings.alwaysOnTop) {
    islandWin.setAlwaysOnTop(true, 'screen-saver');
    islandWin.moveTop();
    // Панель задач / повноекранні застосунки інколи «перебивають» topmost — підтверджуємо
    topmostTimer = setInterval(() => {
      if (islandWin && !islandWin.isDestroyed()) islandWin.setAlwaysOnTop(true, 'screen-saver');
    }, 4000);
  } else {
    islandWin.setAlwaysOnTop(false);
  }
}

// ───── Автозавантаження ─────
// У режимі розробки в автозапуск пишеться electron.exe з шляхом до проєкту, у встановленій версії — Atoll.exe.
function loginOpts() {
  return app.isPackaged ? {} : { path: process.execPath, args: [path.resolve(app.getAppPath())] };
}
function readAutoStart() {
  if (!IS_WIN) return { enabled: !!settings.autoStart, effective: !!settings.autoStart, blocked: false };
  try {
    const st = app.getLoginItemSettings(loginOpts());
    const effective = st.executableWillLaunchAtLogin !== undefined ? !!st.executableWillLaunchAtLogin : !!st.openAtLogin;
    // запис є, але вимкнений у Диспетчері завдань / Параметрах → Програми → Автозавантаження
    return { enabled: !!st.openAtLogin, effective, blocked: !!st.openAtLogin && !effective };
  } catch (e) {
    log('autostart: не вдалося прочитати стан:', e.message);
    return { enabled: !!settings.autoStart, effective: !!settings.autoStart, blocked: false };
  }
}
function applyAutoStart() {
  // enabled: true — заодно знімає заборону, поставлену в Диспетчері завдань
  const opts = { ...loginOpts(), openAtLogin: !!settings.autoStart, enabled: !!settings.autoStart };
  try { app.setLoginItemSettings(opts); } catch (e) { log('autostart:', e.message); }
  const st = readAutoStart();
  log('автозавантаження:', settings.autoStart ? 'увімкнено' : 'вимкнено', st.blocked ? '(заблоковано в Windows)' : '');
}
function syncAutoStart() {
  // прибираємо старий запис часів MyLand (інший ID застосунку), щоб не було двох запусків
  if (IS_WIN && !settings.runKeyMigrated) {
    try { app.setLoginItemSettings({ ...loginOpts(), openAtLogin: false, name: 'ua.myland.island' }); } catch {}
    settings.runKeyMigrated = true;
    if (settings.autoStart) applyAutoStart();
  }
  // перемикач показує те, що насправді стоїть у Windows
  const st = readAutoStart();
  if (st.effective !== !!settings.autoStart && !st.blocked) {
    settings.autoStart = st.effective;
  }
  saveSettings();
}

function createIsland() {
  islandWin = new BrowserWindow({
    width: winW(),
    height: winH(),
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,          // не забирає фокус — розкладка читається з активного вікна
    hasShadow: false,
    show: false,
    alwaysOnTop: settings.alwaysOnTop,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  islandWin.setIgnoreMouseEvents(true, { forward: true });
  islandWin.loadFile(path.join(__dirname, 'src', 'island.html'), { query: { lang: settings.uiLang } });
  islandWin.webContents.on('did-finish-load', () => {
    if (islandWin && !islandWin.isDestroyed()) islandWin.webContents.setZoomFactor(zoom());
  });
  islandWin.once('ready-to-show', () => {
    placeIsland();
    islandWin.showInactive();
    applyOnTop();
  });
  const win = islandWin;
  win.on('closed', () => { if (islandWin === win) islandWin = null; });
  win.webContents.on('render-process-gone', (_e, d) => {
    log('renderer gone:', d.reason);
    recreateIsland('render-process-gone');
  });
}

// Повністю нове вікно — найнадійніший спосіб скинути зламаний стан вводу Windows
function recreateIsland(reason) {
  log('recreate island:', reason);
  const old = islandWin;
  islandWin = null;
  if (old && !old.isDestroyed()) old.destroy();
  mouseInside = false;
  lastInputAt = 0;
  createIsland();   // після завантаження renderer надішле island:ready і отримає весь стан
}

function openSettings(section) {
  section = typeof section === 'string' && /^[a-z]+$/.test(section) ? section : '';
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    if (section) settingsWin.webContents.send('settings:goto', section);
    return;
  }
  settingsWin = new BrowserWindow({
    width: 900,
    height: 680,
    minWidth: 600,
    minHeight: 460,
    title: t('Atoll — налаштування'),
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#121216',
    autoHideMenuBar: true,
    // власна верхня панель; кнопки згорнути/розгорнути/закрити лишаються рідними Windows
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0c0c0f', symbolColor: '#c9c9d1', height: 40 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, 'src', 'settings.html'), { query: { lang: settings.uiLang, section } });
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

function identifyDisplays() {
  displayList().forEach(d => {
    const size = 220;
    const w = new BrowserWindow({
      x: Math.round(d.bounds.x + d.bounds.width / 2 - size / 2),
      y: Math.round(d.bounds.y + d.bounds.height / 2 - size / 2),
      width: size, height: size,
      frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
      focusable: false, resizable: false, show: false, hasShadow: false
    });
    const sel = (settings.displayId === d.id) || (!settings.displayId && d.primary);
    const html = `<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:transparent;font-family:'Segoe UI',sans-serif">
      <div style="width:200px;height:200px;border-radius:44px;background:rgba(10,10,12,.88);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;${sel ? 'box-shadow:0 0 0 4px #4ade80 inset;' : ''}">
      <div style="font-size:110px;font-weight:700;line-height:1">${d.index}</div>
      <div style="font-size:13px;opacity:.7;margin-top:6px">${sel ? t('острівець тут') : ''}</div></div></body>`;
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    w.once('ready-to-show', () => w.showInactive());
    setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 1800);
  });
}

// ───────────────────────── Трей ─────────────────────────
function buildTrayMenu() {
  if (!tray) return;
  const target = targetDisplay().id;
  const displays = displayList().map(d => ({
    label: `${d.index}. ${d.label} — ${d.size.width}×${d.size.height}${d.primary ? ' (' + t('основний') + ')' : ''}`,
    type: 'radio',
    checked: d.id === target,
    click: () => updateSettings({ displayId: d.id })
  }));
  const themes = THEMES.map(th => ({
    label: t(th.name), type: 'radio', checked: settings.theme === th.id,
    click: () => updateSettings({ theme: th.id })
  }));
  const styles = MUSIC_STYLES.map(m => ({
    label: t(m.name), type: 'radio', checked: settings.musicStyle === m.id,
    click: () => updateSettings({ musicStyle: m.id })
  }));
  const langs = I18N.LANGS.map(l => ({
    label: l.name, type: 'radio', checked: settings.uiLang === l.id,
    click: () => updateSettings({ uiLang: l.id })
  }));
  const up = updater.getState();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Atoll', enabled: false },
    { type: 'separator' },
    { label: t('Налаштування…'), click: openSettings },
    { label: t('Тема'), submenu: themes },
    { label: t('Стиль під музику'), submenu: styles },
    { label: t('Мова'), submenu: langs },
    { label: t('Поверх усіх вікон'), type: 'checkbox', checked: !!settings.alwaysOnTop,
      click: m => updateSettings({ alwaysOnTop: m.checked }) },
    { label: t('Запускати разом з Windows'), type: 'checkbox', checked: readAutoStart().effective,
      click: m => updateSettings({ autoStart: m.checked }) },
    ...(settings.favorites.length ? [{
      label: t('Обрані програми'),
      submenu: settings.favorites.map(f => ({ label: f.name, click: () => launchFavorite(f.id) }))
    }] : []),
    { label: t('Монітор'), submenu: displays },
    { label: t('Показати номери моніторів'), click: identifyDisplays },
    { label: t('Оновити погоду'), click: () => scheduleWeather(0) },
    { label: t('Очистити історію сповіщень'), click: () => { notifHistory = []; saveNotifs(); broadcastNotifs(); } },
    { type: 'separator' },
    ...(['available', 'downloading', 'downloaded'].includes(up.status)
      ? [{ label: t('Що нового у версії {v}', { v: up.version }), click: () => openSettings('whatsnew') }] : []),
    up.status === 'downloaded'
      ? { label: t('Встановити оновлення {v} і перезапустити', { v: up.version }), click: () => updater.install() }
      : { label: t('Перевірити оновлення'), enabled: !['dev', 'not-configured', 'unavailable'].includes(up.status), click: () => updater.check() },
    { label: t('Перезапустити острівець'), click: () => { recreateIsland('tray'); native.restart(); notifBridge.restart(); sysBridge.restart(); } },
    { label: t('Відкрити лог'), click: () => require('electron').shell.openPath(logFile()) },
    { type: 'separator' },
    { label: t('Перезапустити'), click: () => { app.relaunch(); app.exit(0); } },
    { label: t('Вийти'), click: () => app.quit() }
  ]));
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 }));
  tray.setToolTip('Atoll');
  tray.on('click', openSettings);
  buildTrayMenu();
}

// ───────────────────────── Оновлення налаштувань ─────────────────────────
function settingsPayload() {
  return { settings, displays: displayList(), currentDisplayId: targetDisplay().id, platform: process.platform, autoStartInfo: readAutoStart(), packaged: app.isPackaged };
}

function updateSettings(patch) {
  const allowed = ['displayId', 'alwaysOnTop', 'offsetY', 'autoStart', 'city',
    'theme', 'accent', 'opacity', 'musicStyle', 'notifications', 'uiLang', 'tuning', 'coverOnline',
    'volTarget', 'capsIndicator', 'calendar', 'downloads', 'eqReactive', 'eqStyle',
    'lyrics', 'shots', 'privacy', 'bluetooth', 'osd', 'fx'];
  const clean = {};
  const prevCal = settings.calendar;
  for (const k of allowed) if (patch && k in patch) clean[k] = patch[k];
  if ('offsetY' in clean) clean.offsetY = Math.max(0, Math.min(80, Number(clean.offsetY) || 0));
  if ('theme' in clean && !THEMES.some(t => t.id === clean.theme)) delete clean.theme;
  if ('musicStyle' in clean && !MUSIC_STYLES.some(m => m.id === clean.musicStyle)) delete clean.musicStyle;
  if ('accent' in clean && clean.accent !== null && !/^#[0-9a-f]{6}$/i.test(String(clean.accent))) delete clean.accent;
  if ('notifications' in clean) {
    const n = { ...settings.notifications, ...(clean.notifications || {}) };
    n.enabled = !!n.enabled;
    n.removeFromWindows = !!n.removeFromWindows;
    n.duration = Math.max(2, Math.min(20, Math.round(Number(n.duration) || 6)));
    n.tgGroup = !!n.tgGroup;
    n.tgHintDismissed = !!n.tgHintDismissed;
    n.tgApiGroups = !!n.tgApiGroups;
    n.tgApiChannels = !!n.tgApiChannels;
    n.tgApiRespectMute = !!n.tgApiRespectMute;
    n.groupByApp = !!n.groupByApp;
    n.compactCounter = n.compactCounter !== false;
    n.mutedApps = Array.isArray(n.mutedApps) ? [...new Set(n.mutedApps.map(String))].slice(0, 200) : [];
    clean.notifications = n;
  }
  if ('uiLang' in clean && !I18N.LANGS.some(l => l.id === clean.uiLang)) delete clean.uiLang;
  if ('coverOnline' in clean) clean.coverOnline = !!clean.coverOnline;
  if ('volTarget' in clean) clean.volTarget = clean.volTarget === 'master' ? 'master' : 'app';
  if ('capsIndicator' in clean) clean.capsIndicator = !!clean.capsIndicator;
  if ('eqReactive' in clean) clean.eqReactive = !!clean.eqReactive;
  if ('eqStyle' in clean && !['bars', 'spectrum', 'wave', 'dots', 'pulse'].includes(clean.eqStyle)) clean.eqStyle = 'bars';
  if ('tuning' in clean) {
    const tn = { ...settings.tuning, ...(clean.tuning || {}) };
    const lim = (v, a, b, d) => Math.max(a, Math.min(b, Math.round(Number(v)) || d));
    tn.hoverDelay = lim(tn.hoverDelay, 0, 600, 80);
    tn.collapseDelay = lim(tn.collapseDelay, 100, 1500, 350);
    tn.animSpeed = lim(tn.animSpeed, 50, 200, 100);
    tn.scale = lim(tn.scale, 80, 150, 100);
    tn.notifPoll = lim(tn.notifPoll, 100, 1000, 150);
    tn.langPoll = lim(tn.langPoll, 100, 1000, 250);
    tn.weatherMin = lim(tn.weatherMin, 5, 60, 15);
    clean.tuning = tn;
  }
  if ('calendar' in clean) clean.calendar = cleanCalendar(clean.calendar);
  cleanWidgets(clean);
  if ('downloads' in clean) {
    const d = { ...settings.downloads, ...(clean.downloads || {}) };
    d.enabled = !!d.enabled;
    d.history = d.history !== false;
    d.folders = Array.isArray(d.folders)
      ? [...new Set(d.folders.map(String).filter(f => path.isAbsolute(f)))].slice(0, 10) : [];
    clean.downloads = d;
  }
  if ('opacity' in clean) clean.opacity = Math.max(30, Math.min(100, Math.round(Number(clean.opacity) || 100)));
  if ('city' in clean) {
    const c = clean.city || {};
    if (typeof c.lat !== 'number' || typeof c.lon !== 'number') delete clean.city;
  }
  if ('displayId' in clean) {
    const d = screen.getAllDisplays().find(x => x.id === clean.displayId);
    if (d) clean.displayKey = displayKeyOf(d);
    else { clean.displayId = null; clean.displayKey = null; }
  }
  settings = { ...settings, ...clean };
  saveSettings();

  if ('displayId' in clean || 'offsetY' in clean) placeIsland();
  if ('alwaysOnTop' in clean) applyOnTop();
  if ('autoStart' in clean) applyAutoStart();
  if ('city' in clean) scheduleWeather(0);
  if (['theme', 'accent', 'opacity', 'musicStyle'].some(k => k in clean)) sendTheme();
  if ('volTarget' in clean || 'capsIndicator' in clean || 'eqReactive' in clean || 'eqStyle' in clean) sendPrefs();
  if ('notifications' in clean) broadcastNotifs();
  if ('calendar' in clean) {
    const urls = f => (f || []).map(x => x.id + x.url + x.enabled).join('|');
    if (urls(clean.calendar.feeds) !== urls(prevCal.feeds)) refreshCalendars(true);
    else calTick(true);
  }
  if ('downloads' in clean) dlWatcher.restart();
  afterWidgets(clean);
  if ('tuning' in clean) applyTuning(patch.tuning || {});
  if ('uiLang' in clean) applyLanguage();

  buildTrayMenu();
  const payload = settingsPayload();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:changed', payload);
  return payload;
}

// ───────────────────────── Мова й тонкі налаштування ─────────────────────────
function applyLanguage() {
  I18N.setLang(settings.uiLang);
  // вікна перевантажуються з новою мовою; острівець отримає весь стан через island:ready
  if (islandWin && !islandWin.isDestroyed()) {
    islandWin.loadFile(path.join(__dirname, 'src', 'island.html'), { query: { lang: settings.uiLang } });
  }
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.setTitle(t('Atoll — налаштування'));
    settingsWin.loadFile(path.join(__dirname, 'src', 'settings.html'), { query: { lang: settings.uiLang } });
  }
}

let langTimer = null, notifTimer = null, cursorTimer = null, mediaTimer = null, tgTimer = null;
function restartPollers() {
  if (!IS_WIN) return;
  clearInterval(langTimer); clearInterval(notifTimer);
  langTimer = setInterval(pollLang, settings.tuning.langPoll);
  notifTimer = setInterval(pollNotifs, settings.tuning.notifPoll);
}

function sendTuning() {
  const tn = settings.tuning;
  send('state:tuning', { hoverDelay: tn.hoverDelay, collapseDelay: tn.collapseDelay, animSpeed: tn.animSpeed });
}

function applyTuning(changed) {
  if ('scale' in changed && islandWin && !islandWin.isDestroyed()) {
    islandWin.webContents.setZoomFactor(zoom());
    placeIsland();
  }
  if ('notifPoll' in changed || 'langPoll' in changed) restartPollers();
  if ('weatherMin' in changed) scheduleWeather(1000);
  sendTuning();
}

// ───────────────────────── Нативний міст (PowerShell) ─────────────────────────
class NativeBridge {
  constructor(script, mode = 'main') {
    this.script = script;
    this.mode = mode;
    this.proc = null;
    this.queue = [];
    this.buf = '';
    this.stopped = false;
  }
  start() {
    if (!IS_WIN || this.stopped) return;
    this.proc = spawn('powershell.exe',
      ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script, this.mode],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).replace(/^﻿/, '').trim();
        this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        const p = this.queue.shift();
        if (!p) continue;
        clearTimeout(p.timer);
        try { p.resolve(JSON.parse(line)); } catch { p.resolve(null); }
      }
    });
    this.proc.stderr.on('data', d => console.error('[native]', d.toString().trim()));
    // Помилки запису в stdin (процес уже завершується) приходять подією, а не винятком —
    // без обробника Node показує «Uncaught Exception: write after end».
    this.proc.stdin.on('error', e => log(`native[${this.mode}]: stdin`, e.code || e.message));
    this.proc.on('error', e => console.error('[native] spawn error', e));
    log(`native[${this.mode}]: міст запущено`);
    this.proc.on('exit', code => {
      log(`native[${this.mode}]: міст завершився, код`, code);
      this.proc = null;
      this.queue.splice(0).forEach(p => { clearTimeout(p.timer); p.resolve(null); });
      if (!this.stopped) setTimeout(() => this.start(), 3000);
    });
  }
  request(cmd, timeout = 15000) {
    return new Promise(resolve => {
      const stdin = this.proc && this.proc.stdin;
      if (this.stopped || !stdin || stdin.destroyed || stdin.writableEnded) return resolve(null);
      const p = { resolve };
      // Якщо відповідь зависла — перезапускаємо процес, щоб не зсунулась черга
      p.timer = setTimeout(() => { if (this.proc) this.proc.kill(); }, timeout);
      this.queue.push(p);
      try { this.proc.stdin.write(cmd + '\n'); } catch { clearTimeout(p.timer); resolve(null); }
    });
  }
  restart() {
    if (!IS_WIN || this.stopped) return;
    if (this.proc) { try { this.proc.kill(); } catch {} }   // обробник exit запустить заново
    else this.start();
  }
  stop() {
    this.stopped = true;
    const proc = this.proc;
    this.proc = null;
    this.queue.splice(0).forEach(p => { clearTimeout(p.timer); p.resolve(null); });
    if (proc) { try { proc.stdin.end(); proc.kill(); } catch {} }
  }
}

function nativeScriptPath() {
  // У зібраному застосунку скрипт лежить у app.asar.unpacked
  return path.join(__dirname, 'native', 'bridge.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}
const native = new NativeBridge(nativeScriptPath(), 'main');
// Окремий процес лише для сповіщень: не чекає в черзі за мовою, музикою й обкладинками
const notifBridge = new NativeBridge(nativeScriptPath(), 'notif');
let notifFailures = 0;

// ───────────────────────── Стан: мова, медіа, погода ─────────────────────────
const busy = { lang: false, media: false, notifs: false };
let capsOn = null;
let lastLang = null;
let media = { ok: false };
let lastCover = null;
let coverSource = null;      // 'player' | 'online'
let coverLogKey = null;
let onlineCoverKey = null;
const onlineCovers = new Map();   // «виконавець|назва» -> data URL | null

// Обкладинка з iTunes Search API (без ключа) — коли плеєр її не передає
async function fetchOnlineCover(title, artist) {
  const clean = x => String(x || '').replace(/\s*[\(\[].*?(remaster|live|version|edit|feat|mix)[^\)\]]*[\)\]]/gi, '').trim();
  const t = clean(title), a = String(artist || '').split(/,|&| feat\.? | ft\.? /i)[0].trim();
  const key = `${a}|${t}`.toLowerCase();
  if (onlineCovers.has(key)) return onlineCovers.get(key);
  onlineCovers.set(key, null);
  try {
    const term = encodeURIComponent(`${a} ${t}`.trim());
    const res = await net.fetch(`https://itunes.apple.com/search?term=${term}&entity=song&limit=8`);
    const j = await res.json();
    const results = (j.results || []).filter(x => x.artworkUrl100);
    const norm = x => String(x || '').toLowerCase();
    const hit = results.find(x => norm(x.artistName).includes(norm(a)) && norm(x.trackName).includes(norm(t).slice(0, 12)))
      || results.find(x => norm(x.artistName).includes(norm(a)))
      || results[0];
    if (!hit) { log('обкладинка онлайн: не знайдено —', a, '—', t); return null; }
    const url = hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/300x300bb.');
    const img = await net.fetch(url);
    if (!img.ok) return null;
    const buf = Buffer.from(await img.arrayBuffer());
    const data = `data:${img.headers.get('content-type') || 'image/jpeg'};base64,${buf.toString('base64')}`;
    onlineCovers.set(key, data);
    if (onlineCovers.size > 200) onlineCovers.delete(onlineCovers.keys().next().value);
    log('обкладинка онлайн знайдена:', hit.artistName, '—', hit.trackName);
    return data;
  } catch (e) {
    log('обкладинка онлайн: помилка —', e.message);
    return null;
  }
}
let mediaFailures = 0;
let weather = null;
let weatherTimer = null;

function send(channel, data) {
  if (islandWin && !islandWin.isDestroyed()) islandWin.webContents.send(channel, data);
}

// дрібні параметри острівця, що не стосуються теми
function sendPrefs() {
  send('state:prefs', { volTarget: settings.volTarget, capsIndicator: settings.capsIndicator !== false, eqReactive: settings.eqReactive !== false, eqStyle: settings.eqStyle || 'bars' });
  if (capsOn !== null) send('state:caps', { on: capsOn, changed: false });
}

function sendTheme() {
  send('state:theme', {
    theme: settings.theme,
    accent: settings.accent,
    opacity: settings.opacity,
    musicStyle: settings.musicStyle
  });
}

async function pollLang() {
  if (busy.lang) return;
  busy.lang = true;
  const r = await native.request('lang');
  busy.lang = false;
  if (!r) return;
  // Caps Lock: сповіщаємо лише про зміну стану
  if (typeof r.caps === 'boolean' && r.caps !== capsOn) {
    const changed = capsOn !== null;
    capsOn = r.caps;
    send('state:caps', { on: capsOn, changed });
  }
  if (!r.id || !r.code) return;
  if (!lastLang || lastLang.id !== r.id) {
    const changed = !!lastLang;
    lastLang = r;
    send('state:lang', { ...r, changed });
  }
}

async function pollMedia() {
  if (busy.media) return;
  busy.media = true;
  const hadProc = !!native.proc;
  const r = await native.request('media');
  busy.media = false;
  if (!r) {
    // кілька порожніх відповідей поспіль — міст «завис», перезапускаємо
    if (hadProc && ++mediaFailures >= 3) { mediaFailures = 0; native.restart(); }
    return;
  }
  mediaFailures = 0;
  if (r.stale) { log('native: медіа-сесія не відповідає, перезапуск мосту'); native.restart(); }
  if (r.ok) {
    const trackKey = `${r.title}|${r.artist}|${r.app}`;
    if (r.coverChanged) {
      lastCover = r.cover ? `data:${r.mime || 'image/jpeg'};base64,${r.cover}` : null;
      coverSource = r.cover ? 'player' : null;
      if (r.cover && coverLogKey !== trackKey + '|ok') { coverLogKey = trackKey + '|ok'; log('обкладинка від плеєра:', r.title, '—', Math.round(r.cover.length * 0.75 / 1024), 'КБ'); }
    }
    // плеєр не віддав обкладинку — пишемо причину в лог (раз на трек)
    if (r.coverErr && coverLogKey !== trackKey) {
      coverLogKey = trackKey;
      log('обкладинка: плеєр не віддав —', r.coverErr, '·', r.app, '·', r.title);
    }
    // запасний варіант: шукаємо обкладинку в інтернеті за назвою й виконавцем
    if (!lastCover && settings.coverOnline && r.title && (r.coverTries >= 2 || r.coverDone === false && r.coverTries >= 8)) {
      if (onlineCoverKey !== trackKey) {
        onlineCoverKey = trackKey;
        fetchOnlineCover(r.title, r.artist).then(data => {
          if (!data || onlineCoverKey !== trackKey || lastCover) return;
          lastCover = data;
          coverSource = 'online';
          if (media.ok && `${media.title}|${media.artist}|${media.app}` === trackKey) {
            media = { ...media, cover: lastCover, coverSource };
            send('state:media', media);
          }
        });
      }
    }
    media = {
      ok: true,
      title: r.title || '',
      artist: r.artist || '',
      album: r.album || '',
      app: r.app || '',
      genres: r.genres || '',
      playing: !!r.playing,
      position: Number(r.position) || 0,
      duration: Number(r.duration) || 0,
      updated: Number(r.updated) || 0,
      receivedAt: Date.now(),
      cover: lastCover,
      coverSource,
      vol: r.vol || null
    };
  } else {
    media = { ok: false };
  }
  send('state:media', media);
  onMediaForLyrics();
}

// Гучність: окремої програми, що грає (якщо знайдено її аудіосесію), або системна
let volBusy = false, volPending = null;
async function setVolume(v) {
  volPending = Math.max(0, Math.min(1, Number(v) || 0));
  if (volBusy) return;                       // під час перетягування повзунка надсилаємо лише останнє значення
  volBusy = true;
  while (volPending !== null) {
    const val = volPending; volPending = null;
    ownVolAt = Date.now();
    const r = await native.request('setvol ' + JSON.stringify({ t: settings.volTarget === 'master' ? 'master' : 'app', v: val }));
    if (r && media.ok) {
      media = { ...media, vol: { ...(media.vol || {}), [r.target === 'app' ? 'app' : 'master']: val, target: r.target } };
    }
  }
  volBusy = false;
}
ipcMain.on('media:volume', (_e, v) => setVolume(v));

async function mediaCommand(cmd) {
  if (!['toggle', 'next', 'prev'].includes(cmd)) return;
  const t0 = Date.now();
  const r = await native.request(cmd);
  log('media cmd', cmd, '→', r ? JSON.stringify(r) : 'немає відповіді', `${Date.now() - t0} мс`);
  if (!r) native.restart();
  setTimeout(pollMedia, 300);
  setTimeout(pollMedia, 1200);
}

async function fetchWeather() {
  const c = settings.city || DEFAULTS.city;
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${c.lat}&longitude=${c.lon}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day'
    + '&daily=temperature_2m_max,temperature_2m_min'
    + '&timezone=auto&forecast_days=1&wind_speed_unit=ms';
  try {
    const res = await net.fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    weather = {
      ok: true,
      city: c.name,
      temp: j.current.temperature_2m,
      feels: j.current.apparent_temperature,
      humidity: j.current.relative_humidity_2m,
      wind: j.current.wind_speed_10m,
      code: j.current.weather_code,
      isDay: j.current.is_day === 1,
      max: j.daily?.temperature_2m_max?.[0],
      min: j.daily?.temperature_2m_min?.[0],
      updated: Date.now()
    };
    send('state:weather', weather);
    return true;
  } catch (e) {
    weather = { ...(weather || {}), ok: !!(weather && weather.ok), city: c.name, error: String(e.message || e) };
    send('state:weather', weather);
    return false;
  }
}

function scheduleWeather(delay) {
  clearTimeout(weatherTimer);
  weatherTimer = setTimeout(async () => {
    const ok = await fetchWeather();
    scheduleWeather(ok ? settings.tuning.weatherMin * 60 * 1000 : 2 * 60 * 1000);
  }, delay);
}

async function searchCity(q) {
  q = String(q || '').trim();
  if (q.length < 2) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=uk&format=json`;
  try {
    const j = await (await net.fetch(url)).json();
    return (j.results || []).map(r => ({
      name: r.name, country: r.country || '', admin: r.admin1 || '', lat: r.latitude, lon: r.longitude
    }));
  } catch {
    return [];
  }
}

// ───────────────────────── Сповіщення ─────────────────────────
const NOTIF_MAX = 300;
const notifFile = () => path.join(app.getPath('userData'), 'notifications.json');
const iconsFile = () => path.join(app.getPath('userData'), 'app-icons.json');
let notifHistory = [];          // найновіші — першими
let appIcons = {};              // appKey -> data URL значка
let notifAccess = 'Unknown';
const seenKeys = new Set();     // щоб не дублювати після перезапуску мосту
const startedAt = Date.now();

function loadNotifs() {
  try { notifHistory = JSON.parse(fs.readFileSync(notifFile(), 'utf8')); } catch { notifHistory = []; }
  if (!Array.isArray(notifHistory)) notifHistory = [];
  try { appIcons = JSON.parse(fs.readFileSync(iconsFile(), 'utf8')) || {}; } catch { appIcons = {}; }
  notifHistory.forEach(n => seenKeys.add(n.key));
  const lastTg = notifHistory.find(isTelegram);
  if (lastTg) telegram.lastNotifAt = lastTg.time;
}

// ───── Telegram ─────
// Telegram Desktop за замовчуванням малює сповіщення власними вікнами — Windows (і острівець)
// їх не бачить. Коли в Telegram увімкнено системні сповіщення, вони йдуть через Windows.
const isTelegram = n => /telegram/i.test(n.appKey || '') || /telegram/i.test(n.app || '');
const telegram = { running: false, path: '', lastNotifAt: 0 };

async function pollTelegram() {
  const r = await native.request('tgstatus');
  if (!r) return;
  const running = !!r.running;
  const p = r.path || telegram.path;
  if (running !== telegram.running || p !== telegram.path) {
    telegram.running = running;
    telegram.path = p;
    broadcastNotifs();
  }
}

function openTelegram(target) {
  const { shell } = require('electron');
  // tg://settings відкриває налаштування Telegram Desktop; якщо схема не зареєстрована — запускаємо exe
  const url = target === 'settings' ? 'tg://settings' : 'tg://';
  shell.openExternal(url).catch(() => {
    try {
      if (telegram.path) spawn(telegram.path, [], { detached: true, stdio: 'ignore' }).unref();
      else spawn('explorer.exe', ['shell:AppsFolder\\Telegram.TelegramDesktop'], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) { log('не вдалося відкрити Telegram:', e.message); }
  });
}

let notifSaveTimer = null;
function saveNotifs() {
  clearTimeout(notifSaveTimer);
  notifSaveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(notifFile(), JSON.stringify(notifHistory), 'utf8');
      fs.writeFileSync(iconsFile(), JSON.stringify(appIcons), 'utf8');
    } catch (e) { log('не вдалося зберегти історію сповіщень:', e.message); }
  }, 400);
}

function notifPayload() {
  return {
    items: notifHistory,
    icons: appIcons,
    access: notifAccess,
    unread: notifHistory.filter(n => !n.read).length,
    settings: settings.notifications,
    telegram: {
      ...telegram,
      muted: settings.notifications.mutedApps.some(k => /telegram/i.test(k)),
      api: (({ status, me }) => ({ status, me }))(tgApi.getState())
    }
  };
}
function broadcastNotifs() {
  const p = notifPayload();
  send('notif:history', p);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('notif:history', p);
}

async function pollNotifs() {
  if (busy.notifs) return;
  busy.notifs = true;
  const hadProc = !!notifBridge.proc;
  const r = await notifBridge.request('notifs', 8000);
  busy.notifs = false;
  if (!r) {
    if (hadProc && ++notifFailures >= 5) { notifFailures = 0; notifBridge.restart(); }
    return;
  }
  notifFailures = 0;

  // значки програм приходять окремо, щоб не затримувати саме сповіщення
  const logos = Array.isArray(r.logos) ? r.logos : (r.logos ? [r.logos] : []);
  for (const l of logos) {
    if (!l || !l.key || !l.data) continue;
    appIcons[l.key] = `data:${l.mime || 'image/png'};base64,${l.data}`;
    send('notif:icon', { appKey: l.key, icon: appIcons[l.key] });
    saveNotifs();
    broadcastNotifs();
  }

  if (r.access && r.access !== notifAccess) {
    notifAccess = r.access;
    log('доступ до сповіщень:', notifAccess);
    broadcastNotifs();
  }

  const items = Array.isArray(r.items) ? r.items : (r.items ? [r.items] : []);
  const ns = settings.notifications;
  let changed = false;

  for (const it of items) {
    const appKey = it.aumid || it.app || 'unknown';
    if (it.logo && !appIcons[appKey]) {
      appIcons[appKey] = `data:${it.mime || 'image/png'};base64,${it.logo}`;
      changed = true;
    }
    const key = `${appKey}|${it.id}|${it.time}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    if (!ns.enabled || ns.mutedApps.includes(appKey)) continue;   // залишаємо Windows

    // Прямий міст із Telegram уже показав це повідомлення — дубль із Windows лише прибираємо
    if (tgApi.isOnline() && isTelegram({ appKey, app: it.app })) {
      if (ns.removeFromWindows) notifBridge.request('nremove ' + Number(it.id));
      continue;
    }

    // Старі сповіщення, що вже лежали в центрі до запуску, — тихо в історію, без показу
    const fresh = !it.time || it.time > startedAt - 10000;
    const n = {
      key,
      id: it.id,
      appKey,
      aumid: it.aumid || '',
      app: it.app || t('Програма'),
      title: it.title || '',
      body: it.body || '',
      time: it.time || Date.now(),
      read: !fresh
    };
    notifHistory.unshift(n);
    changed = true;
    if (isTelegram(n)) { n.tg = true; telegram.lastNotifAt = n.time; }

    if (ns.removeFromWindows) notifBridge.request('nremove ' + Number(it.id));
    if (fresh) {
      send('notif:new', { ...n, icon: appIcons[appKey] || null });
      if (it.time) log('сповіщення', n.app, 'затримка від Windows:', Date.now() - it.time, 'мс');
    }
  }

  if (notifHistory.length > NOTIF_MAX) notifHistory.length = NOTIF_MAX;
  if (changed) { saveNotifs(); broadcastNotifs(); }
}

function openNotifApp(key) {
  const n = notifHistory.find(x => x.key === key);
  if (!n) return;
  n.read = true;
  saveNotifs();
  broadcastNotifs();
  if (n.kind === 'download') {
    if (n.path && fs.existsSync(n.path)) require('electron').shell.showItemInFolder(n.path);
    else if (n.path) require('electron').shell.openPath(path.dirname(n.path));
    return;
  }
  if (n.kind === 'calendar') {
    if (n.link && /^https?:\/\//i.test(n.link)) require('electron').shell.openExternal(n.link);
    return;
  }
  if (n.link && /^tg:\/\//.test(n.link)) {
    require('electron').shell.openExternal(n.link).catch(() => openTelegram('app'));
    return;
  }
  if (isTelegram(n)) { openTelegram('app'); return; }
  // Відкриваємо програму-джерело (найкраще, що доступно без пакета MSIX)
  if (IS_WIN && n.aumid && /^[\w.\-!{}\\ ]+$/.test(n.aumid)) {
    try {
      spawn('explorer.exe', [`shell:AppsFolder\\${n.aumid}`], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) { log('не вдалося відкрити програму', n.aumid, e.message); }
  }
}

ipcMain.handle('notif:get', () => notifPayload());
ipcMain.on('notif:open', (_e, key) => openNotifApp(String(key)));
ipcMain.on('notif:delete', (_e, key) => {
  notifHistory = notifHistory.filter(n => n.key !== key);
  saveNotifs(); broadcastNotifs();
});
ipcMain.on('notif:clear-app', (_e, appKey) => {
  notifHistory = notifHistory.filter(n => n.appKey !== appKey);
  saveNotifs(); broadcastNotifs();
});
ipcMain.on('notif:read-app', (_e, appKey) => {
  let ch = false;
  notifHistory.forEach(n => { if (n.appKey === appKey && !n.read) { n.read = true; ch = true; } });
  if (ch) { saveNotifs(); broadcastNotifs(); }
});
ipcMain.on('notif:clear', () => {
  notifHistory = [];
  saveNotifs(); broadcastNotifs();
});
ipcMain.on('notif:read-all', () => {
  let ch = false;
  notifHistory.forEach(n => { if (!n.read) { n.read = true; ch = true; } });
  if (ch) { saveNotifs(); broadcastNotifs(); }
});
ipcMain.on('notif:mute', (_e, appKey) => {
  const muted = [...settings.notifications.mutedApps, String(appKey)];
  updateSettings({ notifications: { mutedApps: muted } });
});
ipcMain.handle('notif:check-access', async () => {
  const r = await notifBridge.request('naccess');
  if (r && r.access) notifAccess = r.access;
  broadcastNotifs();
  return notifAccess;
});
// ───── Прямий міст із Telegram ─────
function pushNotif(n) {
  if (seenKeys.has(n.key)) return;
  seenKeys.add(n.key);
  const ns = settings.notifications;
  if (!ns.enabled || ns.mutedApps.includes(n.appKey)) return;
  notifHistory.unshift(n);
  if (notifHistory.length > NOTIF_MAX) notifHistory.length = NOTIF_MAX;
  saveNotifs();
  broadcastNotifs();
  send('notif:new', { ...n, icon: appIcons[n.iconKey] || appIcons[n.appKey] || null });
}

function sendTgState(st) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('tg:state', st);
  broadcastNotifs();
}

function initTelegramApi() {
  tgApi.init({
    log,
    onState: sendTgState,
    getOptions: () => ({
      groups: settings.notifications.tgApiGroups,
      channels: settings.notifications.tgApiChannels,
      respectMute: settings.notifications.tgApiRespectMute
    }),
    onMessage: m => {
      const n = {
        key: m.key,
        id: 0,
        appKey: 'telegram-api',
        aumid: '',
        app: 'Telegram',
        title: m.title,
        body: m.body,
        time: m.time,
        read: false,
        tg: true,
        tgApi: true,
        iconKey: m.iconKey,
        link: m.link,
        tgChat: m.chatId,
        tgMsgId: m.msgId,
        tgPeer: m.peer,
        tgGroup: !!m.isGroup,
        tgRead: false
      };
      telegram.lastNotifAt = Date.now();
      pushNotif(n);
      log('tg api: повідомлення, затримка від сервера ~', Date.now() - m.time, 'мс');
    },
    onCall: c => {
      currentCall = c && c.status !== 'ended' ? c : null;
      send('call:state', c ? { ...c, icon: appIcons[c.iconKey] || null } : null);
      if (c) log('tg call стан:', c.status, c.direction, c.name);
    },
    onMissedCall: c => {
      pushNotif({
        key: `tgcall|${c.id}`,
        id: 0,
        appKey: 'telegram-api',
        aumid: '',
        app: 'Telegram',
        title: c.name,
        body: c.video ? t('📹 Пропущений відеодзвінок') : t('📞 Пропущений дзвінок'),
        time: Date.now(),
        read: false,
        tg: true,
        tgApi: true,
        iconKey: c.iconKey,
        link: `tg://user?id=${c.chatId}`,
        tgChat: c.chatId,
        tgMsgId: 0,
        tgPeer: c.peer,
        tgGroup: false,
        tgRead: true,
        missedCall: true
      });
    },
    onRead: (chatId, maxId) => {
      // чат прочитано в Telegram (на будь-якому пристрої)
      let ch = false;
      for (const n of notifHistory) {
        if (n.tgApi && n.tgChat === chatId && n.tgMsgId <= maxId && !n.tgRead) {
          n.tgRead = true; n.read = true; ch = true;
        }
      }
      if (ch) { saveNotifs(); broadcastNotifs(); }
    },
    onAvatar: (iconKey, dataUrl) => {
      appIcons[iconKey] = dataUrl;
      // не роздуваємо кеш аватарок
      const tgKeys = Object.keys(appIcons).filter(k => k.startsWith('tg:'));
      if (tgKeys.length > 300) tgKeys.slice(0, tgKeys.length - 300).forEach(k => delete appIcons[k]);
      saveNotifs();
      send('notif:icon', { appKey: iconKey, icon: dataUrl });
      if (currentCall && currentCall.iconKey === iconKey) send('call:state', { ...currentCall, icon: dataUrl });
      broadcastNotifs();
    }
  });
}

ipcMain.handle('tg:get-state', () => tgApi.getState());

// ───── Дзвінки ─────
let currentCall = null;
function focusTelegram() {
  // запуск exe працюючого Telegram просто виводить його вікно наперед
  if (IS_WIN && telegram.path) {
    try { spawn(telegram.path, [], { detached: true, stdio: 'ignore' }).unref(); return; } catch {}
  }
  openTelegram('app');
}
ipcMain.handle('call:decline', async (_e, id) => tgApi.declineCall(id));
ipcMain.handle('call:message', async (_e, { id, text }) => tgApi.declineWithMessage(id, String(text || '').slice(0, 300)));
ipcMain.on('call:answer', () => focusTelegram());

function markChatReadLocally(chatId, maxId) {
  for (const n of notifHistory) {
    if (n.tgApi && n.tgChat === chatId && n.tgMsgId <= maxId) { n.tgRead = true; n.read = true; }
  }
  saveNotifs();
  broadcastNotifs();
}

ipcMain.handle('tg:reply', async (_e, { key, text }) => {
  const n = notifHistory.find(x => x.key === key);
  if (!n || !n.tgApi) return { ok: false, error: t('Сповіщення не знайдено') };
  const r = await tgApi.reply({ chatId: n.tgChat, peer: n.tgPeer, msgId: n.tgMsgId, isGroup: n.tgGroup, text });
  log('tg reply →', n.title, r.ok ? 'ok' : r.error);
  if (r.ok) {
    n.myReply = String(text).trim().slice(0, 500);
    markChatReadLocally(n.tgChat, n.tgMsgId);
  }
  return r;
});

ipcMain.handle('tg:mark-read', async (_e, key) => {
  const n = notifHistory.find(x => x.key === key);
  if (!n || !n.tgApi) return { ok: false, error: t('Сповіщення не знайдено') };
  const r = await tgApi.markRead({ chatId: n.tgChat, peer: n.tgPeer, msgId: n.tgMsgId });
  if (r.ok) markChatReadLocally(n.tgChat, n.tgMsgId);
  return r;
});

// Клавіатура для поля відповіді: острівець зазвичай не бере фокус (щоб не збивати розкладку),
// тож вмикаємо його лише на час набору відповіді.
ipcMain.on('island:focus', (_e, on) => {
  if (!islandWin || islandWin.isDestroyed()) return;
  if (on) {
    islandWin.setFocusable(true);
    islandWin.focus();
    islandWin.webContents.focus();
  } else {
    islandWin.blur();
    islandWin.setFocusable(false);
  }
});
ipcMain.on('tg:connect', (_e, c) => { tgApi.connect(c && c.apiId ? { apiId: c.apiId, apiHash: c.apiHash } : null); });
ipcMain.on('tg:auth-input', (_e, { step, value }) => tgApi.authInput(step, value));
ipcMain.on('tg:cancel', () => tgApi.cancelAuth());
ipcMain.on('tg:logout', () => tgApi.logout());
ipcMain.on('tg:forget', () => tgApi.forget());
ipcMain.on('tg:open-mytg', () => require('electron').shell.openExternal('https://my.telegram.org/apps'));

ipcMain.on('tg:open', (_e, target) => openTelegram(target === 'settings' ? 'settings' : 'app'));
ipcMain.on('open:winsettings', (_e, page) => {
  const pages = { privacy: 'ms-settings:privacy-notifications', notifications: 'ms-settings:notifications' };
  if (pages[page]) require('electron').shell.openExternal(pages[page]);
});

// ───────────────────────── Обрані програми ─────────────────────────
// Плитки в острівці, що запускають програми, файли й папки одним кліком.
const favIconsFile = () => path.join(app.getPath('userData'), 'fav-icons.json');
let favIcons = {};   // id -> data URL значка
function loadFavIcons() {
  try { favIcons = JSON.parse(fs.readFileSync(favIconsFile(), 'utf8')) || {}; } catch { favIcons = {}; }
}
let favSaveTimer = null;
function saveFavIcons() {
  clearTimeout(favSaveTimer);
  favSaveTimer = setTimeout(() => {
    try { fs.writeFileSync(favIconsFile(), JSON.stringify(favIcons), 'utf8'); } catch {}
  }, 300);
}
function favPayload() { return { items: settings.favorites, icons: favIcons }; }
function broadcastFavs() {
  const p = favPayload();
  send('fav:list', p);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('fav:list', p);
  buildTrayMenu();
}

// ───── Справжні значки: IShellItemImageFactory через native/icons.ps1 ─────
// v2: попередня версія кешу містила зіпсовані значки (помилка копіювання рядків) — не використовуємо її
const iconCacheFile = () => path.join(app.getPath('userData'), 'icon-cache-v2.json');
let iconCache = null;   // ім'я (шлях або shell:AppsFolder\…) -> data URL | null
function loadIconCache() {
  if (iconCache) return;
  try { fs.unlinkSync(path.join(app.getPath('userData'), 'icon-cache.json')); } catch {}
  try { iconCache = JSON.parse(fs.readFileSync(iconCacheFile(), 'utf8')) || {}; } catch { iconCache = {}; }
}
let iconCacheTimer = null;
function saveIconCache() {
  clearTimeout(iconCacheTimer);
  iconCacheTimer = setTimeout(() => {
    const keys = Object.keys(iconCache);
    if (keys.length > 800) keys.slice(0, keys.length - 800).forEach(k => delete iconCache[k]);
    try { fs.writeFileSync(iconCacheFile(), JSON.stringify(iconCache), 'utf8'); } catch {}
  }, 500);
}
const shellName = f => (f.kind === 'app' ? `shell:AppsFolder\\${f.target}` : f.target);

// Витягає значки для списку імен одним процесом PowerShell; onItem — по мірі готовності
function extractShellIcons(names, onItem) {
  return new Promise(resolve => {
    const out = {};
    names = [...new Set((names || []).filter(n => typeof n === 'string' && n && n.length < 1024))];
    if (!IS_WIN || !names.length) return resolve(out);
    const listFile = path.join(app.getPath('temp'), `atoll-icons-${process.pid}-${Date.now()}.json`);
    try { fs.writeFileSync(listFile, JSON.stringify(names), 'utf8'); } catch { return resolve(out); }
    const script = nativeScriptPath().replace(/bridge\.ps1$/, 'icons.ps1');
    const ps = spawn('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, listFile, '64'],
      { windowsHide: true });
    let buf = '';
    ps.stdout.setEncoding('utf8');
    ps.stdout.on('data', ch => {
      buf += ch;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^﻿/, '').trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const o = JSON.parse(line);
          if (!o.k) continue;
          out[o.k] = o.v ? `data:image/png;base64,${o.v}` : null;
          if (onItem) onItem(o.k, out[o.k]);
        } catch {}
      }
    });
    ps.stderr.on('data', d => log('icons.ps1:', String(d).trim().slice(0, 300)));
    const timer = setTimeout(() => { try { ps.kill(); } catch {} }, 90 * 1000);
    const done = () => { clearTimeout(timer); try { fs.unlinkSync(listFile); } catch {} resolve(out); };
    ps.on('exit', done);
    ps.on('error', e => { log('icons.ps1 не запустився:', e.message); done(); });
  });
}

// Значок для одного елемента: кеш → оболонка Windows → запасний app.getFileIcon
async function shellIcon(name, fallbackPath) {
  loadIconCache();
  if (iconCache[name]) return iconCache[name];
  const got = await extractShellIcons([name]);
  if (got[name]) { iconCache[name] = got[name]; saveIconCache(); return got[name]; }
  const p = fallbackPath || (path.isAbsolute(name) ? name : null);
  if (p) {
    try {
      const img = await app.getFileIcon(p, { size: 'large' });
      if (img && !img.isEmpty()) return img.toDataURL();
    } catch {}
  }
  return null;
}

// Один раз оновлюємо значки вже доданих обраних (раніше бралися з ярликів і бували неточні)
async function refreshFavoriteIcons() {
  if (!IS_WIN || !settings.favorites.length || settings.favIconsV === 3) return;
  const names = settings.favorites.map(shellName);
  const got = await extractShellIcons(names);
  let changed = false;
  for (const f of settings.favorites) {
    const v = got[shellName(f)];
    if (v) { favIcons[f.id] = v; loadIconCache(); iconCache[shellName(f)] = v; changed = true; }
  }
  settings.favIconsV = 3;
  saveSettings();
  if (changed) { saveFavIcons(); saveIconCache(); broadcastFavs(); }
  log('значки обраних оновлено:', Object.values(got).filter(Boolean).length, 'з', names.length);
}

function niceName(p) {
  const base = path.basename(p).replace(/\.(lnk|exe|url|appref-ms)$/i, '');
  return base || p;
}

async function addFavorite(item) {
  const list = settings.favorites;
  if (list.length >= 48) return { ok: false, error: t('Забагато обраних (максимум 48)') };
  if (list.some(f => f.kind === item.kind && String(f.target).toLowerCase() === String(item.target).toLowerCase())) {
    return { ok: false, error: t('Уже в обраних') };
  }
  const fav = {
    id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(item.name || '').slice(0, 60) || (item.kind === 'path' ? niceName(item.target) : 'App'),
    kind: item.kind,
    target: String(item.target),
    iconFrom: item.iconFrom || null
  };
  settings.favorites = [...list, fav];
  saveSettings();
  broadcastFavs();
  const icon = await shellIcon(shellName(fav), fav.iconFrom || (fav.kind === 'path' ? fav.target : null));
  if (icon) { favIcons[fav.id] = icon; saveFavIcons(); broadcastFavs(); }
  return { ok: true, id: fav.id };
}

async function addFavoritePaths(paths) {
  let added = 0, last = null;
  for (const p of (paths || []).slice(0, 20)) {
    if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p)) continue;
    let name = niceName(p);
    if (/\.lnk$/i.test(p)) {
      try { const l = require('electron').shell.readShortcutLink(p); if (l.description && l.description.length < 40) name = name || l.description; } catch {}
    }
    const r = await addFavorite({ kind: 'path', target: p, name });
    if (r.ok) added++; else last = r.error;
  }
  return { ok: added > 0, added, error: added ? null : last };
}

function launchFavorite(id) {
  const f = settings.favorites.find(x => x.id === id);
  if (!f) return { ok: false };
  const { shell } = require('electron');
  log('запуск обраного:', f.name);
  if (f.kind === 'app') {
    // програми з меню «Пуск», зокрема з Microsoft Store
    if (!/^[^"<>|\r\n]+$/.test(f.target)) return { ok: false };
    spawn('explorer.exe', [`shell:AppsFolder\\${f.target}`], { detached: true, stdio: 'ignore' }).unref();
    return { ok: true };
  }
  if (!fs.existsSync(f.target)) return { ok: false, error: t('Файл не знайдено: {p}', { p: f.target }) };
  shell.openPath(f.target).then(err => { if (err) log('обране: не вдалося відкрити', f.target, err); });
  return { ok: true };
}

// Список програм із меню «Пуск» (Get-StartApps) + ярлики для значків
let startAppsCache = null;
function scanLnk(dir, out, depth = 0) {
  if (depth > 4) return;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scanLnk(p, out, depth + 1);
    else if (/\.lnk$/i.test(e.name)) {
      const key = e.name.replace(/\.lnk$/i, '').toLowerCase();
      if (!out.has(key)) out.set(key, p);
    }
  }
}
function listStartApps() {
  if (startAppsCache && Date.now() - startAppsCache.at < 5 * 60 * 1000) return Promise.resolve(startAppsCache.list);
  return new Promise(resolve => {
    if (!IS_WIN) return resolve([]);
    const ps = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress';
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
        let apps = [];
        try { apps = JSON.parse(String(stdout).replace(/^\uFEFF/, '')); } catch { apps = []; }
        if (!Array.isArray(apps)) apps = apps ? [apps] : [];
        const lnks = new Map();
        for (const d of [
          path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
          path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
        ]) scanLnk(d, lnks);
        const seen = new Set();
        const list = apps
          .filter(a => a && a.Name && a.AppID && !seen.has(a.AppID) && seen.add(a.AppID))
          .filter(a => !/uninstall|деінсталя|удалени|видален/i.test(a.Name))
          .map(a => ({ name: a.Name, appId: a.AppID, lnk: lnks.get(String(a.Name).toLowerCase()) || null }))
          .sort((x, y) => x.name.localeCompare(y.name, I18N.locale()));
        if (err) log('Get-StartApps:', err.message);
        startAppsCache = { at: Date.now(), list };
        resolve(list);
      });
  });
}

ipcMain.handle('fav:get', () => favPayload());
ipcMain.handle('fav:start-apps', () => listStartApps());
// значки для списку «Пуск»: з кешу одразу, решта — одним процесом, по мірі готовності
ipcMain.handle('fav:icons', async (e, names) => {
  loadIconCache();
  const out = {}, need = [];
  for (const n of (names || []).slice(0, 600)) {
    if (typeof n !== 'string') continue;
    if (iconCache[n] !== undefined) out[n] = iconCache[n]; else need.push(n);
  }
  if (need.length) {
    const sender = e.sender;
    await extractShellIcons(need, (k, v) => {
      iconCache[k] = v;
      if (!sender.isDestroyed()) sender.send('fav:icon', { k, v });
    });
    saveIconCache();
  }
  return out;
});
ipcMain.handle('fav:add-app', (_e, a) => addFavorite({ kind: 'app', target: a.appId, name: a.name, iconFrom: a.lnk || null }));
ipcMain.handle('fav:add-paths', (_e, paths) => addFavoritePaths(paths));
ipcMain.handle('fav:pick', async (_e, kind) => {
  const { dialog } = require('electron');
  const parent = settingsWin && !settingsWin.isDestroyed() ? settingsWin : undefined;
  const r = await dialog.showOpenDialog(parent, kind === 'folder'
    ? { title: t('Виберіть папку'), properties: ['openDirectory', 'multiSelections'] }
    : {
        title: t('Виберіть програму або файл'),
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: t('Програми та ярлики'), extensions: ['exe', 'lnk', 'url', 'appref-ms', 'bat', 'cmd'] },
          { name: t('Усі файли'), extensions: ['*'] }
        ]
      });
  if (r.canceled) return { ok: false, canceled: true };
  return addFavoritePaths(r.filePaths);
});
ipcMain.handle('fav:remove', (_e, id) => {
  settings.favorites = settings.favorites.filter(f => f.id !== id);
  delete favIcons[id];
  saveSettings(); saveFavIcons(); broadcastFavs();
  return true;
});
ipcMain.handle('fav:move', (_e, { id, dir }) => {
  const l = [...settings.favorites];
  const i = l.findIndex(f => f.id === id);
  const j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= l.length) return false;
  [l[i], l[j]] = [l[j], l[i]];
  settings.favorites = l;
  saveSettings(); broadcastFavs();
  return true;
});
ipcMain.handle('fav:rename', (_e, { id, name }) => {
  const f = settings.favorites.find(x => x.id === id);
  if (!f) return false;
  f.name = String(name || '').trim().slice(0, 60) || f.name;
  saveSettings(); broadcastFavs();
  return true;
});
ipcMain.handle('fav:launch', (_e, id) => launchFavorite(id));

// ───────────────────────── Про програму, оновлення, службове ─────────────────────────
function pkgVersion(name) {
  try { return require(name + '/package.json').version; } catch { return null; }
}
ipcMain.handle('app:info', () => ({
  name: 'Atoll',
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  v8: process.versions.v8,
  gramjs: pkgVersion('telegram'),
  updaterLib: pkgVersion('electron-updater'),
  os: `${process.platform} ${require('os').release()}`,
  userData: app.getPath('userData'),
  packaged: app.isPackaged,
  update: updater.getState()
}));
ipcMain.handle('update:check', () => updater.check());

// ───── «Що нового» ─────
const verCmp = (a, b) => {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
const notesCache = new Map();
// нотатки конкретної версії з GitHub (тіло релізу — Markdown із CHANGELOG)
async function fetchReleaseNotes(version) {
  if (notesCache.has(version)) return notesCache.get(version);
  const repo = updater.getRepo();
  if (!repo) return null;
  try {
    const res = await net.fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/tags/v${version}`,
      { headers: { 'User-Agent': 'Atoll', Accept: 'application/vnd.github+json' } });
    if (!res.ok) { log('нотатки релізу: GitHub відповів', res.status); return null; }
    const j = await res.json();
    const out = { version, notes: j.body || '', format: 'md', date: j.published_at || null, url: j.html_url || null };
    notesCache.set(version, out);
    return out;
  } catch (e) { log('нотатки релізу:', e.message); return null; }
}
// what: 'update' — доступна/завантажена версія; 'current' — встановлена
ipcMain.handle('update:notes', async (_e, what) => {
  const st = updater.getState();
  const inf = updater.getInfo();
  if (what !== 'current' && inf) {
    const res = { ...inf, kind: st.status, current: app.getVersion() };
    if (!res.notes) {                     // фід GitHub інколи без тексту — беремо з API
      const n = await fetchReleaseNotes(inf.version);
      if (n) Object.assign(res, { notes: n.notes, format: n.format, url: n.url });
    }
    return res;
  }
  const cur = await fetchReleaseNotes(app.getVersion());
  return cur ? { ...cur, kind: 'current', current: app.getVersion() }
             : { version: app.getVersion(), notes: '', format: 'md', kind: 'current', current: app.getVersion() };
});
const repoReleasesUrl = () => { const r = updater.getRepo(); return r ? `https://github.com/${r.owner}/${r.repo}/releases` : null; };
ipcMain.handle('update:releases-url', () => repoReleasesUrl());

// після оновлення: один раз показуємо «Atoll оновлено до X» з посиланням на «Що нового»
function checkJustUpdated() {
  const cur = app.getVersion();
  const prev = settings.lastRunVersion;
  settings.lastRunVersion = cur;
  saveSettings();
  if (prev && verCmp(cur, prev) > 0) {
    log('Atoll оновлено:', prev, '→', cur);
    setTimeout(() => send('update:notify', { kind: 'installed', version: cur, from: prev }), 5000);
  }
}
ipcMain.on('update:install', () => updater.install());

// ───────── Відкат на попередню версію ─────────
ipcMain.handle('update:releases', async () => {
  try { return { ok: true, current: app.getVersion(), pinned: settings.updatePin || null, list: await updater.listReleases() }; }
  catch (e) { return { ok: false, error: e.message, current: app.getVersion() }; }
});
let rollbackBusy = false;
ipcMain.handle('update:install-version', async (_e, version) => {
  if (rollbackBusy) return { ok: false, error: t('Встановлення вже триває') };
  rollbackBusy = true;
  const toSettings = p => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('update:rollback', p); };
  try {
    log('відкат: встановлення версії', version, 'замість', app.getVersion());
    await updater.installVersion(String(version), p => toSettings({ version, ...p }));
    return { ok: true };
  } catch (e) {
    log('відкат: помилка', e.message);
    rollbackBusy = false;
    return { ok: false, error: e.message };
  }
});
ipcMain.handle('update:unpin', async () => {
  log('відкат: закріплення знято, повертаємось до автооновлень');
  return updater.unpinAndUpdate();
});

// ───────── Еквалайзер: джерело системного звуку ─────────
ipcMain.handle('eq:source', async () => {
  try {
    const { desktopCapturer } = require('electron');
    const src = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    return src[0] ? src[0].id : null;
  } catch (e) { log('еквалайзер: немає джерела', e.message); return null; }
});
ipcMain.on('eq:log', (_e, m) => log('еквалайзер:', String(m).slice(0, 300)));
ipcMain.on('app:open-data', () => require('electron').shell.openPath(app.getPath('userData')));
ipcMain.on('app:open-log', () => require('electron').shell.openPath(logFile()));
ipcMain.on('app:open-url', (_e, url) => {
  if (/^https:\/\/(github\.com|open-meteo\.com|www\.electronjs\.org|gram\.js\.org|my\.telegram\.org)\//.test(String(url))) {
    require('electron').shell.openExternal(String(url));
  }
});
// ───────────────────────── Календар і нагадування ─────────────────────────
const CAL_COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#f87171', '#22d3ee', '#fb923c'];
const CAL_REFRESH_MS = 15 * 60 * 1000;
const calCacheFile = () => path.join(app.getPath('userData'), 'calendar-cache.json');
const remindersFile = () => path.join(app.getPath('userData'), 'reminders.json');
let calCache = {};          // id підписки → { events, fetchedAt, error, name }
let reminders = [];         // власні нагадування: { id, text, at, created }
let calTimer = null;
let calLastSent = '';
const calFired = new Set(); // які нагадування вже показано
const calSnoozed = new Map(); // ключ події → коли показати знову

const CAL_ICON = 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#ef4444"/>' +
  '<rect x="8" y="18" width="48" height="38" rx="6" fill="#fff"/><rect x="18" y="10" width="5" height="12" rx="2.5" fill="#fff"/>' +
  '<rect x="41" y="10" width="5" height="12" rx="2.5" fill="#fff"/><g fill="#ef4444"><rect x="15" y="27" width="8" height="7" rx="2"/>' +
  '<rect x="28" y="27" width="8" height="7" rx="2"/><rect x="41" y="27" width="8" height="7" rx="2"/><rect x="15" y="40" width="8" height="7" rx="2"/>' +
  '<rect x="28" y="40" width="8" height="7" rx="2"/></g></svg>').toString('base64');
const DL_ICON = 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#3b82f6"/>' +
  '<path d="M32 13v26M20 28l12 12 12-12" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M16 47h32" stroke="#fff" stroke-width="6" stroke-linecap="round"/></svg>').toString('base64');

function cleanCalendar(c) {
  const cur = { ...settings.calendar, ...(c || {}) };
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

function loadCalendar() {
  try { calCache = JSON.parse(fs.readFileSync(calCacheFile(), 'utf8')) || {}; } catch { calCache = {}; }
  try { reminders = JSON.parse(fs.readFileSync(remindersFile(), 'utf8')); } catch { reminders = []; }
  if (!Array.isArray(reminders)) reminders = [];
  appIcons['atoll.calendar'] = CAL_ICON;
  appIcons['atoll.downloads'] = DL_ICON;
  // нагадування й події, що вже минули до запуску, повторно не показуємо
  const now = Date.now();
  for (const o of calOccurrences(now - 86400000, now)) {
    if (o.start < now - 5 * 60000) { calFired.add('soon|' + o.key); calFired.add('now|' + o.key); }
  }
}
function saveCalCache() {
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

let calRefreshing = false;
async function refreshCalendars(force) {
  if (calRefreshing) return;
  calRefreshing = true;
  try {
    const now = Date.now();
    const feeds = settings.calendar.feeds;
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
    saveCalCache();
  } finally { calRefreshing = false; }
  calTick(true);
}

function calOccurrences(from, to) {
  const out = [];
  for (const f of settings.calendar.feeds) {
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

function calPayload() {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const items = calOccurrences(from, from + 8 * 86400000)
    .filter(o => o.allDay ? o.end > now.getTime() : Math.max(o.end, o.start) >= now.getTime() - 60000)
    .slice(0, 80);
  const cs = settings.calendar;
  return {
    items,
    settings: { leadMin: cs.leadMin, compactNext: cs.compactNext, compactWindow: cs.compactWindow },
    hasFeeds: cs.feeds.length > 0,
    feeds: cs.feeds.map(f => {
      const c = calCache[f.id] || {};
      return { id: f.id, ok: !!c.fetchedAt && !c.error, error: c.error || '', count: (c.events || []).length, fetchedAt: c.fetchedAt || 0, name: c.name || '' };
    })
  };
}

const calTimeFmt = () => new Intl.DateTimeFormat(I18N.locale(), { hour: '2-digit', minute: '2-digit' });
function calWhen(o) {
  if (o.allDay) return t('Весь день');
  const f = calTimeFmt();
  return o.end > o.start ? `${f.format(o.start)}–${f.format(o.end)}` : f.format(o.start);
}

function calAlert(o, kind) {
  const p = { ...o, kind, icon: CAL_ICON };
  send('cal:alert', p);
  // і в історію сповіщень — без окремого тосту
  const key = `cal|${kind}|${o.key}`;
  if (!seenKeys.has(key)) {
    seenKeys.add(key);
    const body = [kind === 'soon' ? t('Через {n} хв', { n: Math.max(1, Math.round((o.start - Date.now()) / 60000)) }) : (o.reminder ? '' : t('Починається зараз')),
      o.reminder ? '' : calWhen(o), o.location].filter(Boolean).join(' · ');
    notifHistory.unshift({
      key, id: 0, appKey: 'atoll.calendar', aumid: '', kind: 'calendar',
      app: o.reminder ? t('Нагадування') : (o.calName || t('Календар')),
      title: o.title || t('Подія'), body, time: Date.now(), read: false, link: o.join || ''
    });
    if (notifHistory.length > NOTIF_MAX) notifHistory.length = NOTIF_MAX;
    saveNotifs(); broadcastNotifs();
  }
  log('календар: нагадування', kind, o.title);
}

function calTick(forceSend) {
  const now = Date.now();
  // пора оновити підписки?
  if (settings.calendar.feeds.some(f => f.enabled && (!calCache[f.id] || now - (calCache[f.id].tryAt || 0) > CAL_REFRESH_MS))) refreshCalendars(false);

  const lead = settings.calendar.leadMin * 60000;
  for (const o of calOccurrences(now - 10 * 60000, now + Math.max(lead, 60000) + 60000)) {
    if (o.allDay) continue;
    const sn = calSnoozed.get(o.key);
    if (sn) {
      if (now >= sn) { calSnoozed.delete(o.key); calAlert(o, 'snooze'); }
      continue;
    }
    if (!o.reminder && lead > 0 && now >= o.start - lead && now < o.start - 30000 && !calFired.has('soon|' + o.key)) {
      calFired.add('soon|' + o.key);
      calAlert(o, 'soon');
    } else if (now >= o.start - 15000 && now < o.start + 5 * 60000 && !calFired.has('now|' + o.key)) {
      calFired.add('now|' + o.key);
      calFired.add('soon|' + o.key);
      calAlert(o, 'now');
    }
  }
  // виконані нагадування прибираємо через годину
  const before = reminders.length;
  reminders = reminders.filter(r => r.at > now - 3600000);
  if (reminders.length !== before) saveReminders();

  const p = calPayload();
  const sig = JSON.stringify(p);
  if (forceSend || sig !== calLastSent) {
    calLastSent = sig;
    send('cal:state', p);
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('cal:state', p);
  }
}

ipcMain.handle('cal:get', () => calPayload());
ipcMain.handle('cal:add-reminder', (_e, r) => {
  const text = String((r && r.text) || '').trim().slice(0, 200);
  const at = Number(r && r.at);
  if (!text) return { ok: false, error: t('Напишіть, про що нагадати') };
  if (!Number.isFinite(at) || at < Date.now() - 60000) return { ok: false, error: t('Час уже минув') };
  if (reminders.length >= 200) return { ok: false, error: t('Забагато нагадувань') };
  reminders.push({ id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, at, created: Date.now() });
  saveReminders();
  calTick(true);
  return { ok: true };
});
ipcMain.on('cal:remove-reminder', (_e, id) => {
  reminders = reminders.filter(r => r.id !== id);
  saveReminders();
  calTick(true);
});
ipcMain.on('cal:snooze', (_e, { key, min }) => {
  const m = Math.max(1, Math.min(120, Number(min) || 5));
  calSnoozed.set(String(key), Date.now() + m * 60000);
});
ipcMain.on('cal:open', (_e, url) => {
  if (/^https?:\/\//i.test(String(url || ''))) require('electron').shell.openExternal(String(url));
});
ipcMain.handle('cal:refresh', async () => { await refreshCalendars(true); return calPayload(); });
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

// ───────────────────────── Завантаження браузерів ─────────────────────────
const recentDownloads = new Map();   // id → { path, name } — для «Відкрити» / «Показати в папці»
function dlFolders() {
  const d = settings.downloads;
  if (!d.enabled) return [];
  return d.folders.length ? d.folders : [app.getPath('downloads')];
}
function fmtSize(b) {
  const u = [t('Б'), t('КБ'), t('МБ'), t('ГБ')];
  let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return (i ? b.toFixed(b < 10 ? 1 : 0) : b) + ' ' + u[i];
}
async function onDownloadDone(d) {
  recentDownloads.set(d.id, { path: d.path, name: d.name });
  if (recentDownloads.size > 50) recentDownloads.delete(recentDownloads.keys().next().value);
  let icon = null;
  try { icon = (await app.getFileIcon(d.path, { size: 'large' })).toDataURL(); } catch {}
  log('завантажено:', d.name, fmtSize(d.size));
  send('dl:done', { id: d.id, name: d.name, size: d.size, icon });
  if (settings.downloads.history) {
    const key = 'dl|' + d.id + '|' + d.path;
    seenKeys.add(key);
    notifHistory.unshift({
      key, id: 0, appKey: 'atoll.downloads', aumid: '', kind: 'download', path: d.path,
      app: t('Завантаження'), title: d.name, body: fmtSize(d.size), time: Date.now(), read: false
    });
    if (notifHistory.length > NOTIF_MAX) notifHistory.length = NOTIF_MAX;
    saveNotifs(); broadcastNotifs();
  }
}
const dlWatcher = Downloads.create({
  getFolders: dlFolders,
  onUpdate: list => send('dl:state', list),
  onDone: d => { onDownloadDone(d).catch(e => log('завантаження:', e.message)); },
  log
});
ipcMain.on('dl:open', (_e, id) => {
  const d = recentDownloads.get(String(id));
  if (d && fs.existsSync(d.path)) require('electron').shell.openPath(d.path);
});
ipcMain.on('dl:show', (_e, id) => {
  const d = recentDownloads.get(String(id));
  if (d && fs.existsSync(d.path)) require('electron').shell.showItemInFolder(d.path);
});
ipcMain.handle('dl:default-folder', () => app.getPath('downloads'));
ipcMain.handle('dl:pick-folder', async () => {
  const { dialog } = require('electron');
  const parent = settingsWin && !settingsWin.isDestroyed() ? settingsWin : undefined;
  const r = await dialog.showOpenDialog(parent, { properties: ['openDirectory'], defaultPath: app.getPath('downloads') });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});


// ───────────────────────── Віджети: текст пісні, скріншоти, мікрофон/камера, Bluetooth, гучність/яскравість, курси ─────────────────────────
const sysBridge = new NativeBridge(nativeScriptPath(), 'sys');
let sysTimer = null, privTimer = null, btTimer = null, fxTimer = null;
let ownVolAt = 0;

function widgetPrefs() {
  return { lyrics: settings.lyrics, shots: { enabled: settings.shots.enabled }, privacy: settings.privacy,
    bluetooth: settings.bluetooth, osd: settings.osd, fx: settings.fx };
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
function cleanTrack(title, artist) {
  let t0 = String(title || '').replace(/\s*[\(\[][^)\]]*(official|video|audio|lyric|visuali[sz]er|music video|mv|hd|4k|remaster)[^)\]]*[\)\]]/gi, '')
    .replace(/\s*\|.*$/, '').trim();
  let a = String(artist || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t0);
  if (m && (!a || t0.toLowerCase().startsWith(a.toLowerCase()) || /youtube|chrome|edge|firefox|opera/i.test(media.app || ''))) { a = m[1].trim(); t0 = m[2].trim(); }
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
  const { title, artist } = cleanTrack(m.title, m.artist);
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
function onMediaForLyrics() {
  if (!settings.lyrics.enabled || !media.ok || !media.title) return;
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
  const { clipboard } = require('electron');
  const img = clipboard.readImage();
  if (img.isEmpty()) return;
  const { width, height } = img.getSize();
  if (width < 32 || height < 32) return;
  const png = img.toPNG();
  const hash = require('crypto').createHash('sha1').update(png).digest('hex');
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
function shotFolder() { return settings.shots.folder || path.join(app.getPath('pictures'), 'Screenshots'); }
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
ipcMain.on('shot:show', (_e, id) => { const s = shots.get(String(id)); if (s && s.saved) require('electron').shell.showItemInFolder(s.saved); });
ipcMain.on('shot:open', (_e, id) => {
  try { const s = shots.get(String(id)); const f = (s && s.saved) || saveShot(id, true); if (f) require('electron').shell.openPath(f); } catch (e) { log('скріншот:', e.message); }
});
ipcMain.on('shot:edit', (_e, id) => {
  try {
    const s = shots.get(String(id)); const f = (s && s.saved) || saveShot(id, true);
    if (f) spawn('mspaint.exe', [f], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) { log('скріншот:', e.message); }
});
ipcMain.handle('shot:pick-folder', async () => {
  const { dialog } = require('electron');
  const r = await dialog.showOpenDialog(settingsWin && !settingsWin.isDestroyed() ? settingsWin : undefined, { properties: ['openDirectory'], defaultPath: shotFolder() });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
});
ipcMain.handle('shot:default-folder', () => path.join(app.getPath('pictures'), 'Screenshots'));

// ── Гучність і яскравість (своє табло замість стандартного) ──
let lastVol = null, lastMute = null, lastBr = null, osdHidden = false;
async function sysTick() {
  if (busy.sys) return;
  busy.sys = true;
  const o = settings.osd;
  const wantHide = !!(o.volume && o.hideNative);
  const arg = { br: !!o.brightness, hideOsd: wantHide, restoreOsd: !wantHide && osdHidden };
  const r = await sysBridge.request('tick ' + JSON.stringify(arg));
  busy.sys = false;
  if (!r || !r.ok) return;
  osdHidden = wantHide;
  // буфер обміну
  if (clipSeq === null) clipSeq = r.clipSeq;
  else if (r.clipSeq !== clipSeq) {
    clipSeq = r.clipSeq;
    if (r.clipImg && settings.shots.enabled) { try { handleClipImage(); } catch (e) { log('скріншот:', e.message); } }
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
  if (busy.priv || !settings.privacy.enabled) {
    if (!settings.privacy.enabled && (privNow.mic.length || privNow.cam.length)) { privNow = { mic: [], cam: [] }; send('priv:state', privNow); }
    return;
  }
  busy.priv = true;
  const self = path.basename(process.execPath, '.exe').toLowerCase();
  const r = await sysBridge.request('privacy ' + self);
  busy.priv = false;
  if (!r || !r.ok) return;
  const next = { mic: (r.mic || []).filter(Boolean), cam: (r.cam || []).filter(Boolean) };
  if (JSON.stringify(next) !== JSON.stringify(privNow)) {
    const started = { mic: next.mic.filter(x => !privNow.mic.includes(x)), cam: next.cam.filter(x => !privNow.cam.includes(x)) };
    privNow = next;
    log('мікрофон:', next.mic.join(', ') || '—', '· камера:', next.cam.join(', ') || '—');
    send('priv:state', { ...privNow, started, toast: settings.privacy.toast });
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
  if (busy.bt || !settings.bluetooth.enabled) return;
  busy.bt = true;
  const r = await sysBridge.request('bt');
  busy.bt = false;
  if (!r || !r.ok || r.pending) return;
  const list = (r.devices || []).map(d => ({ id: d.id, name: d.name || 'Bluetooth', battery: d.battery >= 0 ? d.battery : null, kind: btKind(d) }));
  const prev = btNow;
  btNow = list;
  if (prev) {
    const t0 = settings.bluetooth.toast;
    for (const d of list) if (!prev.some(p => p.id === d.id)) { log('Bluetooth: підключено', d.name, d.battery != null ? d.battery + '%' : ''); if (t0) send('bt:event', { type: 'connected', device: d }); }
    for (const p of prev) if (!list.some(d => d.id === p.id)) { log('Bluetooth: відключено', p.name); if (t0) send('bt:event', { type: 'disconnected', device: p }); btLow.delete(p.id); }
    for (const d of list) {
      const low = d.battery != null && d.battery <= settings.bluetooth.lowAt;
      if (low && !btLow.has(d.id)) { btLow.add(d.id); send('bt:event', { type: 'low', device: d }); }
      else if (!low) btLow.delete(d.id);
    }
  } else list.forEach(d => { if (d.battery != null && d.battery <= settings.bluetooth.lowAt) btLow.add(d.id); });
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
  if (!settings.fx.enabled) return;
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
  const f = settings.fx;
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
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('fx:state', p);
}
ipcMain.handle('fx:get', () => fxPayload());

function sendWidgets() {
  send('state:widgets', widgetPrefs());
  if (lyricsNow) send('lyrics', lyricsNow);
  send('priv:state', privNow);
  if (btNow) send('bt:state', btNow);
  send('fx:state', fxPayload());
}
function startWidgets() {
  if (!IS_WIN) return;
  sysBridge.start();
  sysTimer = setInterval(sysTick, 250);
  privTimer = setInterval(privTick, 1500);
  btTimer = setInterval(btTick, 4000);
  setTimeout(refreshFx, 4000);
  fxTimer = setInterval(refreshFx, 60 * 60 * 1000);
}
function stopWidgets() {
  [sysTimer, privTimer, btTimer, fxTimer].forEach(clearInterval);
  sysBridge.stop();
}
function cleanWidgets(clean) {
  const B = v => !!v;
  if ('lyrics' in clean) { const l = { ...settings.lyrics, ...clean.lyrics }; clean.lyrics = { enabled: B(l.enabled), compact: B(l.compact) }; }
  if ('shots' in clean) {
    const s = { ...settings.shots, ...clean.shots };
    clean.shots = { enabled: B(s.enabled), folder: typeof s.folder === 'string' && (!s.folder || path.isAbsolute(s.folder)) ? s.folder : '' };
  }
  if ('privacy' in clean) { const p = { ...settings.privacy, ...clean.privacy }; clean.privacy = { enabled: B(p.enabled), toast: B(p.toast) }; }
  if ('bluetooth' in clean) {
    const b = { ...settings.bluetooth, ...clean.bluetooth };
    clean.bluetooth = { enabled: B(b.enabled), toast: B(b.toast), lowAt: Math.max(5, Math.min(50, Math.round(Number(b.lowAt) || 15))) };
  }
  if ('osd' in clean) { const o = { ...settings.osd, ...clean.osd }; clean.osd = { volume: B(o.volume), brightness: B(o.brightness), hideNative: B(o.hideNative) }; }
  if ('fx' in clean) {
    const f = { ...settings.fx, ...clean.fx };
    const cc = x => /^[A-Z]{3}$/.test(String(x)) ? String(x) : null;
    const list = [...new Set((Array.isArray(f.list) ? f.list : []).map(cc).filter(Boolean))].slice(0, 12);
    clean.fx = { enabled: B(f.enabled), base: cc(f.base) || 'UAH', list, compact: f.compact && list.includes(f.compact) ? f.compact : '' };
  }
}
function afterWidgets(clean) {
  if (['lyrics', 'shots', 'privacy', 'bluetooth', 'osd', 'fx'].some(k => k in clean)) send('state:widgets', widgetPrefs());
  if ('lyrics' in clean && settings.lyrics.enabled) { lyricsKey = ''; onMediaForLyrics(); }
  if ('fx' in clean) { if (settings.fx.enabled && !fxData) refreshFx(); else sendFx(); }
  if ('bluetooth' in clean && !settings.bluetooth.enabled) { btNow = null; send('bt:state', []); }
}

ipcMain.handle('app:reset', () => {
  // скидаємо лише налаштування; історію сповіщень і сесію Telegram не чіпаємо
  const keep = { calendar: settings.calendar, city: settings.city, favorites: settings.favorites, autoStart: settings.autoStart, runKeyMigrated: settings.runKeyMigrated, lastRunVersion: settings.lastRunVersion };
  settings = { ...DEFAULTS, ...keep, notifications: { ...DEFAULTS.notifications }, tuning: { ...DEFAULTS.tuning }, downloads: { ...DEFAULTS.downloads } };
  saveSettings();
  I18N.setLang(settings.uiLang);
  placeIsland(); applyOnTop(); applyAutoStart(); sendTheme(); restartPollers(); sendTuning();
  if (islandWin && !islandWin.isDestroyed()) islandWin.webContents.setZoomFactor(zoom());
  buildTrayMenu();
  applyLanguage();
  return true;
});

// ───────────────────────── IPC ─────────────────────────
// ───────── Наведення: визначаємо самі за позицією курсора ─────────
// Не покладаємось на { forward: true }: після сну / блокування Windows скидає хук миші,
// mouseenter перестає приходити і вікно назавжди лишається «прозорим» для кліків.
let hitRect = { w: 250, h: 38 };     // поточний розмір острівця (надсилає renderer)
let mouseInside = false;
let cursorTick = 0;

// Самоперевірка вводу: курсор рухається над острівцем, а вікно не отримало жодної події миші —
// значить Windows «загубила» вікно для вводу (буває після сну екрана). Лікуємо.
let lastInputAt = 0;       // остання подія миші, яку отримав renderer
let insideSince = 0;
let insideMoved = false;
let lastCursor = null;
let healStage = 0;
let healAt = 0;

function softHeal() {
  if (!islandWin || islandWin.isDestroyed()) return;
  log('soft heal: вікно не отримує мишу');
  islandWin.setIgnoreMouseEvents(true);
  islandWin.setIgnoreMouseEvents(false);
  const b = islandWin.getBounds();
  islandWin.setBounds({ ...b, height: b.height + 1 });
  islandWin.setBounds(b);
  if (settings.alwaysOnTop) islandWin.setAlwaysOnTop(true, 'screen-saver');
  islandWin.moveTop();
}

function checkInputHealth(now) {
  if (!mouseInside || !insideMoved) return;
  if (lastInputAt >= insideSince) return;           // події доходять — все гаразд
  if (now - insideSince < 1200 || now - healAt < 1500) return;
  healAt = now;
  if (healStage === 0) {
    healStage = 1;
    softHeal();
  } else {
    healStage = 0;
    recreateIsland('no mouse input');
  }
  insideSince = now;                                  // чекаємо нових подій уже після лікування
  insideMoved = false;
}

function setClickThrough(through) {
  if (!islandWin || islandWin.isDestroyed()) return;
  if (through) islandWin.setIgnoreMouseEvents(true, { forward: true });
  else islandWin.setIgnoreMouseEvents(false);
}

function pollCursor() {
  if (!islandWin || islandWin.isDestroyed() || !islandWin.isVisible()) return;
  const p = screen.getCursorScreenPoint();
  const b = islandWin.getBounds();
  const x = p.x - b.x;
  const y = p.y - b.y;
  const hw = hitRect.w * zoom(), hh = hitRect.h * zoom();   // renderer надсилає розмір у CSS-пікселях
  const left = (b.width - hw) / 2;
  const inside = x >= left && x <= left + hw && y >= 0 && y <= hh;

  const now = Date.now();
  const moved = !lastCursor || lastCursor.x !== p.x || lastCursor.y !== p.y;
  lastCursor = p;

  if (inside !== mouseInside) {
    mouseInside = inside;
    if (inside) { insideSince = now; insideMoved = false; }
    setClickThrough(!inside);
    send('island:hover', inside);
  } else if (inside && moved) {
    insideMoved = true;
  }
  checkInputHealth(now);

  if (++cursorTick % 40 === 0) {
    // раз на ~2 с підтверджуємо стан — на випадок, якщо система його скинула
    setClickThrough(!mouseInside);
  }
}

ipcMain.on('island:rect', (_e, r) => {
  if (r && r.w > 0 && r.h > 0) hitRect = { w: Number(r.w), h: Number(r.h) };
});
ipcMain.on('island:mouse', () => { /* застаріле: наведення визначає pollCursor */ });
ipcMain.on('island:input', () => { lastInputAt = Date.now(); healStage = 0; });

// ───────── Відновлення після сну / блокування ─────────
let wakeTimer = null;
function recoverAfterWake(reason) {
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => {
    log('відновлення після', reason);
    recreateIsland('wake: ' + reason);   // нове вікно замість «латання» старого
    native.restart();                    // свіжий зв'язок із медіа-сесіями Windows
    notifBridge.restart();
    sysBridge.restart();
    tgApi.ensureConnected();
  }, 1500);
}
ipcMain.on('island:ready', () => {
  sendTheme();
  sendPrefs();
  send('fav:list', favPayload());
  sendTuning();
  if (currentCall) send('call:state', { ...currentCall, icon: appIcons[currentCall.iconKey] || null });
  send('notif:history', notifPayload());
  if (lastLang) send('state:lang', { ...lastLang, changed: false });
  send('state:media', media);
  if (weather) send('state:weather', weather);
  send('state:platform', { platform: process.platform });
  send('cal:state', calPayload());
  send('dl:state', dlWatcher.snapshot());
  sendWidgets();
});
ipcMain.on('media:cmd', (_e, cmd) => mediaCommand(cmd));
ipcMain.on('settings:open', (_e, section) => openSettings(section));
ipcMain.on('display:identify', identifyDisplays);
ipcMain.handle('settings:get', () => settingsPayload());
ipcMain.handle('settings:set', (_e, patch) => updateSettings(patch));
ipcMain.handle('weather:search', (_e, q) => searchCity(q));

// ───────────────────────── Запуск ─────────────────────────
app.whenReady().then(() => {
  trimLog();
  log('старт Atoll', app.getVersion(), 'Electron', process.versions.electron);
  loadSettings();
  I18N.setLang(settings.uiLang);
  syncAutoStart();
  loadFavIcons();
  checkJustUpdated();
  setTimeout(refreshFavoriteIcons, 4000);
  loadNotifs();
  loadCalendar();
  createIsland();
  initTelegramApi();
  updater.init({
    log,
    getPinned: () => settings.updatePin || null,
    setPinned: v => { settings.updatePin = v || null; saveSettings(); },
    onNotify: n => {
      log('оновлення:', n.kind, n.version);
      send('update:notify', n);
      buildTrayMenu();
    },
    onState: st => {
      buildTrayMenu();
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('update:state', st);
      if (st.status === 'downloaded') log('оновлення', st.version, 'завантажено — встановиться під час виходу');
    }
  });
  createTray();

  const onDisplaysChanged = () => {
    placeIsland();
    setClickThrough(!mouseInside);
    buildTrayMenu();
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:changed', settingsPayload());
  };
  screen.on('display-added', onDisplaysChanged);
  screen.on('display-removed', onDisplaysChanged);
  screen.on('display-metrics-changed', onDisplaysChanged);

  cursorTimer = setInterval(pollCursor, 50);
  powerMonitor.on('resume', () => recoverAfterWake('resume'));
  powerMonitor.on('unlock-screen', () => recoverAfterWake('unlock-screen'));
  if (IS_WIN) {
    native.start();
    notifBridge.start();
    restartPollers();
    mediaTimer = setInterval(pollMedia, 1500);
    setTimeout(pollTelegram, 3000);
    tgTimer = setInterval(pollTelegram, 10000);
  }
  scheduleWeather(500);
  setTimeout(() => refreshCalendars(false), 2500);
  calTimer = setInterval(() => calTick(false), 15000);
  dlWatcher.start();
  startWidgets();
});

app.on('second-instance', openSettings);
app.on('window-all-closed', () => { /* острівець живе у треї */ });
app.on('before-quit', () => {
  // Спершу зупиняємо всі опитування, щоб ніхто не писав у міст, який закривається
  // (інакше під час «Оновити» → quitAndInstall вилітало «write after end»).
  [topmostTimer, langTimer, notifTimer, cursorTimer, mediaTimer, tgTimer].forEach(clearInterval);
  clearTimeout(weatherTimer);
  clearInterval(calTimer);
  dlWatcher.stop();
  stopWidgets();
  native.stop();
  notifBridge.stop();
});
