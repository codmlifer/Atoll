'use strict';
const I18N = window.ATOLL_I18N;
const T = I18N.t;
I18N.translateDom(document.body);
const $ = s => document.querySelector(s);
const $$q = s => document.querySelectorAll(s);
let state = null;

const { THEMES } = window.MYLAND_THEMES;

function buildThemes() {
  const box = $('#themes');
  THEMES.forEach(t => {
    const b = document.createElement('button');
    b.className = 'theme';
    b.dataset.id = t.id;
    b.innerHTML = `<div class="stage"><div class="pill"><span class="ptime">12:45</span>
      <span class="dot"><i style="height:5px"></i><i style="height:10px"></i><i style="height:7px"></i></span></div></div>
      <div class="tname"></div>`;
    const pill = b.querySelector('.pill');
    pill.style.background = t.bg;
    pill.style.color = t.fg;
    pill.style.boxShadow = `inset 0 0 0 1px ${t.border}` + (t.neon ? `, 0 0 10px ${t.accent}66` : '');
    b.querySelectorAll('.dot i').forEach(i => { i.style.background = t.accent; });
    b.querySelector('.tname').textContent = T(t.name);
    b.addEventListener('click', async () => render(await myland.setSettings({ theme: t.id })));
    box.appendChild(b);
  });
}
buildThemes();

function renderLook(s) {
  document.querySelectorAll('.theme').forEach(b => b.classList.toggle('sel', b.dataset.id === s.theme));
  const t = THEMES.find(x => x.id === s.theme) || THEMES[0];
  if (document.activeElement !== $('#accent')) $('#accent').value = s.accent || t.accent;
  $('#accentReset').disabled = !s.accent;
  $('#accentReset').style.opacity = s.accent ? 1 : .45;
  if (document.activeElement !== $('#opacity')) $('#opacity').value = s.opacity;
  $('#opacityVal').textContent = `${s.opacity}%`;
  document.querySelectorAll('#musicStyle input').forEach(i => { i.checked = i.value === s.musicStyle; });
  $('#coverOnline').checked = s.coverOnline !== false;
  document.querySelectorAll('#volTarget button').forEach(b => b.classList.toggle('sel', b.dataset.v === (s.volTarget || 'app')));
  $('#capsIndicator').checked = s.capsIndicator !== false;
  $('#eqReactive').checked = s.eqReactive !== false;
  document.querySelectorAll('#eqStyle button').forEach(b => b.classList.toggle('sel', b.dataset.v === (s.eqStyle || 'bars')));
  if (typeof renderPin === 'function') renderPin();
}

let accT;
$('#accent').addEventListener('input', e => {
  clearTimeout(accT);
  accT = setTimeout(async () => render(await myland.setSettings({ accent: e.target.value })), 80);
});
$('#accentReset').addEventListener('click', async () => render(await myland.setSettings({ accent: null })));

let opT;
$('#opacity').addEventListener('input', e => {
  $('#opacityVal').textContent = `${e.target.value}%`;
  clearTimeout(opT);
  opT = setTimeout(async () => render(await myland.setSettings({ opacity: Number(e.target.value) })), 40);
});

document.querySelectorAll('#musicStyle input').forEach(i =>
  i.addEventListener('change', async () => render(await myland.setSettings({ musicStyle: i.value }))));

function render(p) {
  state = p;
  const s = p.settings;
  renderLook(s);
  if (typeof renderCalSettings === 'function') { renderCalSettings(); renderDlSettings(); }
  if (typeof renderWidgetSettings === 'function') renderWidgetSettings();

  // Монітори
  const box = $('#displays');
  box.innerHTML = '';
  p.displays.forEach(d => {
    const b = document.createElement('button');
    b.className = 'disp' + (d.id === p.currentDisplayId ? ' sel' : '');
    b.innerHTML = `<div class="num"></div><div class="meta"><div class="name"></div><div class="det"></div></div>`;
    b.querySelector('.num').textContent = d.index;
    b.querySelector('.name').textContent = d.label;
    b.querySelector('.det').textContent =
      T('{w}×{h} · масштаб {s}%', { w: d.size.width, h: d.size.height, s: Math.round(d.scaleFactor * 100) });
    if (d.primary) {
      const t = document.createElement('span');
      t.className = 'tag'; t.textContent = T('основний');
      b.appendChild(t);
    }
    b.addEventListener('click', async () => render(await myland.setSettings({ displayId: d.id })));
    box.appendChild(b);
  });

  $('#onTop').checked = !!s.alwaysOnTop;
  // автозавантаження: показуємо реальний стан у Windows
  const ai = p.autoStartInfo || { effective: !!s.autoStart, blocked: false };
  $('#autoStart').checked = !!ai.effective;
  $('#autoHint').textContent = ai.blocked
    ? T('Вимкнено в Диспетчері завдань — увімкніть перемикач, щоб дозволити знову')
    : ai.effective
      ? (p.packaged ? T('Atoll запускається після входу в Windows і чекає в треї') : T('Режим розробки: в автозапуск додано electron.exe з цим проєктом'))
      : T('Atoll не запускається сам — лише вручну');
  if (document.activeElement !== $('#offset')) $('#offset').value = s.offsetY;
  $('#offsetVal').textContent = `${s.offsetY} px`;

  $('#weatherOn').checked = s.weatherEnabled !== false;
  $('#cityCard').classList.toggle('off', s.weatherEnabled === false);
  const c = s.city || {};
  $('#currentCity').innerHTML = '';
  $('#currentCity').append(T('Зараз: '));
  const bEl = document.createElement('b');
  bEl.textContent = [c.name, c.admin, c.country].filter(Boolean).join(', ');
  $('#currentCity').append(bEl);
}

$('#identify').addEventListener('click', () => myland.identify());
$('#onTop').addEventListener('change', async e => render(await myland.setSettings({ alwaysOnTop: e.target.checked })));
$('#autoStart').addEventListener('change', async e => render(await myland.setSettings({ autoStart: e.target.checked })));

let offT;
$('#offset').addEventListener('input', e => {
  $('#offsetVal').textContent = `${e.target.value} px`;
  clearTimeout(offT);
  offT = setTimeout(async () => render(await myland.setSettings({ offsetY: Number(e.target.value) })), 60);
});

// пошук міста: розділ «Погода» і майстер першого запуску
function citySearch(inp, box, onPick) {
  let timer, seq = 0;
  inp.addEventListener('input', () => {
    clearTimeout(timer);
    const q = inp.value, my = ++seq;
    timer = setTimeout(async () => {
      const list = await myland.searchCity(q);
      if (my !== seq) return;                      // уже набрали щось інше
      box.innerHTML = '';
      if (q.trim().length >= 2 && !list.length) {
        const d = document.createElement('div');
        d.className = 'res'; d.style.cursor = 'default'; d.textContent = T('Нічого не знайдено');
        box.appendChild(d);
        return;
      }
      list.forEach(r => {
        const d = document.createElement('div');
        d.className = 'res';
        d.textContent = r.name + ' ';
        const sm = document.createElement('small');
        sm.textContent = [r.admin, r.country].filter(Boolean).join(', ');
        d.appendChild(sm);
        d.addEventListener('click', async () => {
          box.innerHTML = '';
          inp.value = '';
          render(await myland.setSettings({ city: r }));
          if (onPick) onPick(r);
        });
        box.appendChild(d);
      });
    }, 350);
  });
}
citySearch($('#city'), $('#results'));

// ───────── Сповіщення ─────────
let notif = null;
const ACCESS_TEXT = {
  Allowed: [T('Дозволено'), 'ok'],
  Denied: [T('Заборонено — увімкніть у параметрах Windows'), 'bad'],
  Unspecified: [T('Не надано — увімкніть у параметрах Windows'), 'bad'],
  Unavailable: [T('Недоступно в цій версії Windows'), 'bad'],
  Error: [T('Помилка доступу — перевірте параметри Windows'), 'bad'],
  Unknown: [T('Перевірка…'), '']
};

function renderNotif(p) {
  notif = p;
  const s = p.settings;
  const [txt, cls] = ACCESS_TEXT[p.access] || [p.access, ''];
  const hint = $('#nAccessHint');
  hint.textContent = txt;
  hint.className = 'hint ' + cls;

  $('#nEnabled').checked = !!s.enabled;
  $('#nGroupByApp').checked = !!s.groupByApp;
  $('#nCompactCounter').checked = s.compactCounter !== false;
  $('#nRemove').checked = !!s.removeFromWindows;
  if (document.activeElement !== $('#nDuration')) $('#nDuration').value = s.duration;
  $('#nDurationVal').textContent = T('{n} с', { n: s.duration });

  const names = {};
  p.items.forEach(n => { if (!names[n.appKey]) names[n.appKey] = n.app; });
  const box = $('#nMuted');
  box.innerHTML = '';
  if (!s.mutedApps.length) {
    const d = document.createElement('span');
    d.className = 'none';
    d.textContent = T('Немає. Додати програму можна кнопкою 🔕 в історії острівця.');
    box.appendChild(d);
  }
  s.mutedApps.forEach(k => {
    const c = document.createElement('span');
    c.className = 'chip';
    c.textContent = names[k] || k;
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = T('Знову показувати');
    x.addEventListener('click', () =>
      myland.setSettings({ notifications: { mutedApps: s.mutedApps.filter(m => m !== k) } }));
    c.appendChild(x);
    box.appendChild(c);
  });

  // Telegram
  const tg = p.telegram || {};
  const st = $('#tgState');
  if (tg.api && tg.api.status === 'online') {
    st.textContent = T('Не потрібно: працює пряме підключення (дублі з Windows острівець прибирає сам)');
    st.className = 'hint ok';
  } else if (tg.muted) {
    st.textContent = T('Telegram у списку ігнорованих програм');
    st.className = 'hint bad';
  } else if (tg.lastNotifAt) {
    const t = new Date(tg.lastNotifAt);
    st.textContent = T('Сповіщення доходять ✓ · останнє {time}', { time: t.toLocaleString(I18N.locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) });
    st.className = 'hint ok';
  } else if (tg.running) {
    st.textContent = T('Telegram запущено, але його сповіщення ще не надходили — найімовірніше, вимкнено системні сповіщення (див. кроки нижче)');
    st.className = 'hint bad';
  } else {
    st.textContent = T('Telegram не запущено');
    st.className = 'hint';
  }
  $('#tgGroup').checked = s.tgGroup !== false;
  $('#tgaGroups').checked = s.tgApiGroups !== false;
  $('#tgaChannels').checked = !!s.tgApiChannels;
  $('#tgaMute').checked = s.tgApiRespectMute !== false;

  $('#nHistHint').textContent = p.items.length
    ? T('{n} у історії, непрочитаних: {u}', { n: p.items.length, u: p.unread })
    : T('Порожня');
}

$('#nEnabled').addEventListener('change', e => myland.setSettings({ notifications: { enabled: e.target.checked } }));
$('#nRemove').addEventListener('change', e => myland.setSettings({ notifications: { removeFromWindows: e.target.checked } }));
let nDurT;
$('#nDuration').addEventListener('input', e => {
  $('#nDurationVal').textContent = T('{n} с', { n: e.target.value });
  clearTimeout(nDurT);
  nDurT = setTimeout(() => myland.setSettings({ notifications: { duration: Number(e.target.value) } }), 120);
});
$('#nCheck').addEventListener('click', async () => {
  $('#nAccessHint').textContent = T('Перевірка…');
  await myland.notifCheckAccess();
});
$('#tgOpen').addEventListener('click', () => myland.tgOpen('settings'));
$('#tgGroup').addEventListener('change', e => myland.setSettings({ notifications: { tgGroup: e.target.checked } }));
$('#nPrivacy').addEventListener('click', () => myland.openWinSettings('privacy'));
$('#nWinSettings').addEventListener('click', () => myland.openWinSettings('notifications'));
$('#nClearAll').addEventListener('click', e => {
  const b = e.currentTarget;
  if (b.dataset.confirm !== '1') {
    b.dataset.confirm = '1';
    b.textContent = T('Точно?');
    setTimeout(() => { b.dataset.confirm = ''; b.textContent = T('Очистити'); }, 2500);
    return;
  }
  b.dataset.confirm = '';
  b.textContent = T('Очистити');
  myland.notifClear();
});

// ───────── Telegram напряму ─────────
const TGA_STEPS = {
  phone:    { label: T('Номер телефону'), ph: T('+380…'), type: 'tel' },
  code:     { label: T('Код підтвердження'), ph: T('12345'), type: 'text' },
  password: { label: T('Пароль двоетапної перевірки'), ph: T('Пароль'), type: 'password' }
};
let tga = null;

let guideInit = false;
function renderTga(st) {
  // інструкція: відкрита, поки Telegram не підключено; далі — як залишив користувач
  if (!guideInit && st.status !== 'connecting') {
    guideInit = true;
    $('#tgGuide').open = st.status !== 'online';
  }
  tga = st;
  const status = $('#tgaStatus');
  const dot = $('#tgaDot');
  dot.className = 'sdot';
  const show = id => ['tgaCreds', 'tgaAuth', 'tgaOnline'].forEach(x => $('#' + x).classList.toggle('hidden', x !== id));

  switch (st.status) {
    case 'online':
      status.textContent = T('Підключено як {who}', { who: st.me ? st.me.name + (st.me.username ? ' (@' + st.me.username + ')' : '') : '…' });
      dot.classList.add('online');
      show('tgaOnline');
      break;
    case 'connecting':
      status.textContent = T('Підключення…');
      dot.classList.add('busy');
      show(st.step ? 'tgaAuth' : 'tgaCreds');
      $('#tgaConnect').disabled = true;
      $('#tgaNext').disabled = true;
      break;
    case 'auth': {
      const s = TGA_STEPS[st.step] || TGA_STEPS.phone;
      status.textContent = T('Вхід у Telegram');
      dot.classList.add('busy');
      show('tgaAuth');
      $('#tgaAuthLabel').textContent = s.label;
      const inp = $('#tgaAuthInput');
      if (inp.dataset.step !== st.step) { inp.value = ''; inp.dataset.step = st.step; }
      inp.type = s.type;
      inp.placeholder = s.ph;
      $('#tgaAuthHint').textContent =
        st.step === 'code' ? (st.viaApp ? T('Код надіслано в Telegram на іншому вашому пристрої') : T('Код надіслано SMS'))
        : st.step === 'password' ? (st.hint ? T('Підказка: {h}', { h: st.hint }) : '')
        : T('У міжнародному форматі');
      $('#tgaNext').disabled = false;
      setTimeout(() => inp.focus(), 50);
      break;
    }
    case 'unavailable':
    case 'error':
      status.textContent = st.status === 'unavailable' ? T('Недоступно') : T('Помилка');
      dot.classList.add('err');
      show('tgaCreds');
      break;
    default:
      status.textContent = st.hasCreds ? T('Не підключено (ключі API збережено)') : T('Не підключено');
      show('tgaCreds');
  }
  if (st.status !== 'connecting') $('#tgaConnect').disabled = false;

  const err = $('#tgaErr');
  err.textContent = st.error || '';
  err.classList.toggle('hidden', !st.error);
  // помилка на кроці ключів — показуємо під статусом
  if (st.error && st.status !== 'auth') status.textContent += ' — ' + st.error;

  if (st.apiId && document.activeElement !== $('#tgaApiId') && !$('#tgaApiId').value) $('#tgaApiId').value = st.apiId;
  $('#tgaApiHash').placeholder = st.hasCreds ? T('API hash (збережено — можна не вводити)') : T('API hash (32 символи)');
  if (!st.encryption) {
    status.textContent += T(' · ⚠ шифрування Windows недоступне, сесія не зберігатиметься');
  }
}

$('#tgaMyTg').addEventListener('click', e => { e.preventDefault(); myland.tgOpenMyTelegram(); });
$('#tgaConnect').addEventListener('click', () => {
  const apiId = $('#tgaApiId').value.trim();
  const apiHash = $('#tgaApiHash').value.trim();
  myland.tgConnect(apiHash ? { apiId, apiHash } : null);   // без hash — використовуємо збережені ключі
  $('#tgaApiHash').value = '';
});
function tgaSubmit() {
  if (!tga || !tga.step) return;
  const v = $('#tgaAuthInput').value;
  if (!v.trim()) return;
  $('#tgaNext').disabled = true;
  myland.tgAuthInput(tga.step, v);
  $('#tgaAuthInput').value = '';
}
$('#tgaNext').addEventListener('click', tgaSubmit);
$('#tgaAuthInput').addEventListener('keydown', e => { if (e.key === 'Enter') tgaSubmit(); });
$('#tgaCancel').addEventListener('click', () => myland.tgCancel());
$('#tgaLogout').addEventListener('click', e => {
  const b = e.currentTarget;
  if (b.dataset.confirm !== '1') {
    b.dataset.confirm = '1'; b.textContent = T('Точно вийти?');
    setTimeout(() => { b.dataset.confirm = ''; b.textContent = T('Вийти з Telegram'); }, 2500);
    return;
  }
  myland.tgLogout();
});
$('#tgaForget').addEventListener('click', () => myland.tgForget());
$('#tgaGroups').addEventListener('change', e => myland.setSettings({ notifications: { tgApiGroups: e.target.checked } }));
$('#tgaChannels').addEventListener('change', e => myland.setSettings({ notifications: { tgApiChannels: e.target.checked } }));
$('#tgaMute').addEventListener('change', e => myland.setSettings({ notifications: { tgApiRespectMute: e.target.checked } }));

myland.on('tg:state', renderTga);
myland.tgGetState().then(renderTga);

myland.on('notif:history', renderNotif);
myland.getNotifs().then(renderNotif);

myland.on('settings:changed', render);
myland.getSettings().then(render);

// ───────── Бічне меню: перехід до розділів і підсвітка поточного ─────────
(() => {
  const content = $('#content');
  const items = [...document.querySelectorAll('.nav-item')];
  const sections = items.map(i => document.getElementById('sec-' + i.dataset.sec));
  let lock = 0;

  items.forEach((it, idx) => it.addEventListener('click', () => {
    lock = Date.now();
    setActive(idx);
    content.scrollTo({ top: sections[idx].offsetTop - 8, behavior: 'smooth' });
  }));

  function setActive(idx) { items.forEach((it, i) => it.classList.toggle('active', i === idx)); }

  content.addEventListener('scroll', () => {
    if (Date.now() - lock < 600) return;          // не перебиваємо плавний перехід після кліку
    const y = content.scrollTop + 80;
    let idx = 0;
    sections.forEach((s, i) => { if (s.offsetTop <= y) idx = i; });
    setActive(idx);
  }, { passive: true });
})();

// колір акценту вікна налаштувань — як в острівця
function applyWindowAccent(s) {
  const t = (window.MYLAND_THEMES.THEMES.find(x => x.id === s.theme) || window.MYLAND_THEMES.THEMES[0]);
  let a = s.accent || t.accent;
  if (t.light && !s.accent) a = '#4f8cff';      // світлий акцент теми надто темний для темного вікна — беремо яскравіший
  document.documentElement.style.setProperty('--accent', a);
}
myland.on('settings:changed', p => applyWindowAccent(p.settings));
myland.getSettings().then(p => applyWindowAccent(p.settings));


// ───────── Мова інтерфейсу ─────────
(() => {
  const box = $('#langs');
  const cur = I18N.getLang();
  I18N.LANGS.forEach(l => {
    const b = document.createElement('button');
    b.className = 'lang-btn' + (l.id === cur ? ' sel' : '');
    b.innerHTML = '<span class="code"></span><span class="lname"></span>';
    b.querySelector('.code').textContent = l.id === 'uk' ? 'UA' : l.id.toUpperCase();
    b.querySelector('.lname').textContent = l.name;
    b.addEventListener('click', () => { if (l.id !== I18N.getLang()) myland.setSettings({ uiLang: l.id }); });
    box.appendChild(b);
  });
})();

// ───────── Про програму ─────────
const UPD_TEXT = {
  dev: 'Режим розробки (npm start) — оновлення працюють лише у встановленій версії',
  'not-configured': 'Не налаштовано: вкажіть свій репозиторій GitHub у package.json → build.publish',
  unavailable: 'Бібліотека оновлень недоступна',
  idle: 'Автоматична перевірка кожні 6 годин',
  checking: 'Перевірка…',
  latest: 'Встановлено останню версію',
  available: 'Знайдено версію {v}, завантаження…',
  downloading: 'Завантаження версії {v}: {p}%',
  downloaded: 'Версію {v} завантажено — встановиться під час перезапуску',
  pinned: 'Закріплено поточну версію — автооновлення вимкнено',
  'pinned-available': 'Вийшла версія {v}, але автооновлення вимкнено: закріплено поточну версію',
  error: 'Помилка: {e}'
};
function renderUpdate(st) {
  st = st || { status: 'idle' };
  window.__updState = st;
  $('#updStatus').textContent = T(UPD_TEXT[st.status] || st.status, { v: st.version || '', p: st.percent || 0, e: st.error || '' });
  $('#updCheck').disabled = ['dev', 'not-configured', 'unavailable', 'checking', 'downloading'].includes(st.status);
  $('#updInstall').classList.toggle('hidden', st.status !== 'downloaded');
}
$('#updCheck').addEventListener('click', async () => { renderUpdate({ status: 'checking' }); renderUpdate(await myland.updateCheck()); });
$('#updInstall').addEventListener('click', () => myland.updateInstall());
myland.on('update:state', renderUpdate);

function renderLibs(info) {
  const libs = [
    { n: 'Electron', v: info.electron, d: T('Каркас застосунку · Chromium {c}, Node.js {n}', { c: info.chrome, n: info.node }), l: 'MIT', u: 'https://www.electronjs.org/' },
    { n: 'GramJS', v: info.gramjs, d: T('Пряме підключення до Telegram (MTProto), пакет npm «telegram»'), l: 'MIT', u: 'https://gram.js.org/' },
    { n: 'electron-updater', v: info.updaterLib, d: T('Оновлення через GitHub Releases'), l: 'MIT', u: 'https://github.com/electron-userland/electron-builder' },
    { n: 'electron-builder', v: null, d: T('Збірка інсталятора Windows (NSIS)'), l: 'MIT', u: 'https://github.com/electron-userland/electron-builder' },
    { n: 'OCHA COD-AB', v: null, d: T('Межі на карті тривог, спрощено · Картографія через OCHA'), l: 'CC BY-IGO', u: 'https://data.humdata.org/dataset/cod-ab-ukr' },
    { n: 'Open-Meteo', v: null, d: T('Погода й пошук міст · Weather data by Open-Meteo.com'), l: 'CC BY 4.0', u: 'https://open-meteo.com/' },
    { n: 'Windows Runtime', v: null, d: T('Керування медіа (SMTC) і читання сповіщень (UserNotificationListener)'), l: 'Windows', u: null },
    { n: 'Segoe UI · Segoe UI Emoji', v: null, d: T('Системні шрифти й емодзі Windows'), l: 'Windows', u: null }
  ];
  const box = $('#libs');
  box.innerHTML = '';
  libs.forEach(x => {
    const r = document.createElement('div');
    r.className = 'lib';
    r.innerHTML = '<div class="grow"><div><span class="lname"></span><span class="lver"></span></div><div class="ldesc"></div></div><span class="lic"></span>';
    r.querySelector('.lname').textContent = x.n;
    r.querySelector('.lver').textContent = x.v ? 'v' + x.v : '';
    r.querySelector('.ldesc').textContent = x.d;
    r.querySelector('.lic').textContent = x.l;
    if (x.u) {
      const a = document.createElement('a');
      a.textContent = T('Сайт');
      a.addEventListener('click', () => myland.openUrl(x.u));
      r.appendChild(a);
    }
    box.appendChild(r);
  });
}

myland.appInfo().then(info => {
  $('#aboutVer').textContent = T('Версія {v} · Electron {e} · {os}', { v: info.version, e: info.electron, os: info.os });
  renderLibs(info);
  renderUpdate(info.update);
});

// тонкі налаштування
function renderTuning(tn) {
  document.querySelectorAll('[data-tune]').forEach(inp => {
    const k = inp.dataset.tune;
    if (document.activeElement !== inp) inp.value = tn[k];
    inp.nextElementSibling.textContent = `${inp.value} ${T(inp.nextElementSibling.dataset.unit)}`;
  });
}
document.querySelectorAll('[data-tune]').forEach(inp => {
  let timer;
  inp.addEventListener('input', () => {
    inp.nextElementSibling.textContent = `${inp.value} ${T(inp.nextElementSibling.dataset.unit)}`;
    clearTimeout(timer);
    timer = setTimeout(() => myland.setSettings({ tuning: { [inp.dataset.tune]: Number(inp.value) } }), 150);
  });
});
myland.getSettings().then(p => renderTuning(p.settings.tuning));
myland.on('settings:changed', p => renderTuning(p.settings.tuning));

$('#openLog').addEventListener('click', () => myland.openLog());
$('#showLog').addEventListener('click', () => myland.showLog());
$('#openData').addEventListener('click', () => myland.openData());
$('#resetAll').addEventListener('click', async e => {
  const b = e.currentTarget;
  if (b.dataset.confirm !== '1') {
    b.dataset.confirm = '1'; b.textContent = T('Точно скинути?');
    setTimeout(() => { b.dataset.confirm = ''; b.textContent = T('Скинути'); }, 2500);
    return;
  }
  await myland.resetSettings();
});

// посилання на my.telegram.org в інструкції (і в перекладених варіантах)
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act="mytg"]');
  if (a) { e.preventDefault(); myland.tgOpenMyTelegram(); }
});


// ───────── Обрані програми ─────────
let favData = { items: [], icons: {} };
let renaming = null;
const PLACEHOLDER_COLORS = ['#e17076', '#faa774', '#a695e7', '#7bc862', '#6ec9cb', '#65aadd', '#ee7aae'];
function colorFor(key) { let h = 0; for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) | 0; return PLACEHOLDER_COLORS[Math.abs(h) % PLACEHOLDER_COLORS.length]; }
function letters(name) {
  const w = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
  return ((w[0] || '?').charAt(0) + (w[1] ? w[1].charAt(0) : '')).toUpperCase();
}
function fillFavIcon(box, icon, name, key) {
  box.innerHTML = '';
  if (icon) { const im = document.createElement('img'); im.src = icon; im.alt = ''; box.appendChild(im); box.style.background = ''; }
  else { box.textContent = letters(name); box.style.background = colorFor(key); }
}
function showFavErr(msg) {
  const e = $('#favErr');
  e.textContent = msg || '';
  e.classList.toggle('hidden', !msg);
  if (msg) setTimeout(() => e.classList.add('hidden'), 5000);
}

function renderFavs(p) {
  favData = p || favData;
  const box = $('#favList');
  box.innerHTML = '';
  if (!favData.items.length) {
    const d = document.createElement('div');
    d.className = 'fav-empty';
    d.textContent = T('Поки порожньо. Додані програми з’являться в острівці на вкладці з плитками.');
    box.appendChild(d);
    return;
  }
  favData.items.forEach((f, i) => {
    const r = document.createElement('div');
    r.className = 'fav-row';
    r.innerHTML = `<div class="fav-ico"></div><div class="fav-text"><div class="fav-name"></div><div class="fav-path"></div></div>
      <div class="fav-btns">
        <button data-a="up" title="${T('Вище')}">▲</button><button data-a="down" title="${T('Нижче')}">▼</button>
        <button data-a="ren" title="${T('Перейменувати')}">✎</button><button data-a="run" title="${T('Запустити')}">▶</button>
        <button data-a="del" class="del" title="${T('Прибрати')}">✕</button>
      </div>`;
    fillFavIcon(r.querySelector('.fav-ico'), favData.icons[f.id], f.name, f.id);
    r.querySelector('.fav-path').textContent = f.kind === 'app' ? T('Програма з меню «Пуск»') : f.target;
    const nm = r.querySelector('.fav-name');
    if (renaming === f.id) {
      const inp = document.createElement('input');
      inp.value = f.name;
      nm.appendChild(inp);
      const done = async ok => { renaming = null; if (ok) await myland.favRename(f.id, inp.value); else renderFavs(); };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
      inp.addEventListener('blur', () => done(true));
      setTimeout(() => { inp.focus(); inp.select(); }, 20);
    } else nm.textContent = f.name;
    r.querySelector('[data-a="up"]').disabled = i === 0;
    r.querySelector('[data-a="down"]').disabled = i === favData.items.length - 1;
    r.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', async () => {
      const a = b.dataset.a;
      if (a === 'up') myland.favMove(f.id, -1);
      else if (a === 'down') myland.favMove(f.id, 1);
      else if (a === 'ren') { renaming = f.id; renderFavs(); }
      else if (a === 'run') { const res = await myland.favLaunch(f.id); if (res && res.error) showFavErr(res.error); }
      else if (a === 'del') myland.favRemove(f.id);
    }));
    box.appendChild(r);
  });
}
myland.on('fav:list', renderFavs);
myland.favGet().then(renderFavs);

$('#favPickFile').addEventListener('click', async () => { const r = await myland.favPick('file'); if (r && !r.ok && !r.canceled) showFavErr(r.error); });
$('#favPickFolder').addEventListener('click', async () => { const r = await myland.favPick('folder'); if (r && !r.ok && !r.canceled) showFavErr(r.error); });

// перетягування в список
(() => {
  const card = $('#favCard');
  let depth = 0;
  card.addEventListener('dragenter', e => { e.preventDefault(); depth++; card.classList.add('drag'); });
  card.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  card.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; card.classList.remove('drag'); } });
  card.addEventListener('drop', async e => {
    e.preventDefault(); depth = 0; card.classList.remove('drag');
    const paths = [...e.dataTransfer.files].map(f => myland.pathForFile(f)).filter(Boolean);
    if (!paths.length) return;
    const r = await myland.favAddPaths(paths);
    if (r && !r.ok) showFavErr(r.error);
  });
  // щоб випадково кинутий файл поза карткою не відкрився у вікні
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
})();

// вибір із меню «Пуск»
let startApps = null;
const iconCache = {};
function renderStartList() {
  const list = $('#startList');
  const q = $('#startSearch').value.trim().toLowerCase();
  list.innerHTML = '';
  if (!startApps) {
    list.innerHTML = '<div class="modal-empty"></div>';
    list.firstChild.textContent = T('Завантаження списку програм…');
    return;
  }
  const items = startApps.filter(a => !q || a.name.toLowerCase().includes(q));
  if (!items.length) {
    list.innerHTML = '<div class="modal-empty"></div>';
    list.firstChild.textContent = T('Нічого не знайдено');
    return;
  }
  const have = new Set(favData.items.filter(f => f.kind === 'app').map(f => f.target));
  const needIcons = [];
  for (const a of items.slice(0, 400)) {
    const r = document.createElement('div');
    r.className = 'sa-row' + (have.has(a.appId) ? ' added' : '');
    r.innerHTML = '<div class="fav-ico"></div><div class="sa-name"></div><div class="sa-add"></div>';
    r.querySelector('.sa-name').textContent = a.name;
    r.querySelector('.sa-add').textContent = have.has(a.appId) ? T('✓ додано') : T('+ Додати');
    const ico = r.querySelector('.fav-ico');
    const key = saKey(a);
    ico.dataset.key = key;
    fillFavIcon(ico, iconCache[key], a.name, a.appId);
    if (iconCache[key] === undefined) needIcons.push(key);
    r.addEventListener('click', async () => {
      if (r.classList.contains('added')) return;
      const res = await myland.favAddApp(a);
      if (res && res.ok) { r.classList.add('added'); r.querySelector('.sa-add').textContent = T('✓ додано'); }
    });
    list.appendChild(r);
  }
  loadIcons(needIcons);
}
// значок програми з меню «Пуск» — той самий, що показує Windows (за ID програми)
const saKey = a => 'shell:AppsFolder\\' + a.appId;
function applyIcon(k, v) {
  if (!v) return;
  document.querySelectorAll('#startList .fav-ico').forEach(box => {
    if (box.dataset.key === k) fillFavIcon(box, v, '', k);
  });
}
async function loadIcons(keys) {
  keys = keys.filter(k => iconCache[k] === undefined);
  if (!keys.length) return;
  keys.forEach(k => { iconCache[k] = null; });       // щоб не запитувати повторно
  const got = await myland.favIcons(keys);            // з кешу — одразу, решта приходить подіями
  for (const [k, v] of Object.entries(got)) { iconCache[k] = v; applyIcon(k, v); }
}
myland.on('fav:icon', ({ k, v }) => { iconCache[k] = v; applyIcon(k, v); });
$('#favFromStart').addEventListener('click', async () => {
  $('#startModal').classList.remove('hidden');
  $('#startSearch').value = '';
  renderStartList();
  setTimeout(() => $('#startSearch').focus(), 50);
  if (!startApps) { startApps = await myland.favStartApps(); renderStartList(); }
});
$('#startSearch').addEventListener('input', renderStartList);
$('#startClose').addEventListener('click', () => $('#startModal').classList.add('hidden'));
$('#startModal').addEventListener('click', e => { if (e.target.id === 'startModal') $('#startModal').classList.add('hidden'); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#startModal').classList.add('hidden'); });

// перехід до розділу за запитом острівця («Змінити» на вкладці програм)
function gotoSection(sec) {
  if (sec === 'welcome') { openWelcome(1); return; }
  if (sec === 'whatsnew') {                  // зі сповіщення про оновлення в острівці
    gotoSection('about');
    setTimeout(() => openNotes('update'), 250);
    return;
  }
  const it = document.querySelector(`.nav-item[data-sec="${sec}"]`);
  if (it) it.click();
}
myland.on('settings:goto', gotoSection);

// ───────── Пошук у налаштуваннях ─────────
(() => {
  const inp = $('#navSearch'), box = $('#navResults'), side = $('.side'), content = $('#content');
  const norm = x => x.toLowerCase().replace(/[’ʼ`]/g, "'").replace(/\s+/g, ' ').trim();
  let found = [], at = 0;

  // індекс збираємо щоразу наново: рядки ховаються, з'являються й міняють текст
  function index() {
    const out = [];
    content.querySelectorAll('section').forEach(sec => {
      const title = sec.dataset.title || (document.querySelector(`.nav-item[data-sec="${sec.id.slice(4)}"] span`) || {}).textContent || '';
      out.push({ el: sec, label: title, group: '', more: (sec.querySelector('.sec-head p') || {}).textContent || '' });
      let h = '';
      sec.querySelectorAll('h2, .row').forEach(el => {
        if (el.closest('.hidden')) return;
        if (el.tagName === 'H2') { h = el.textContent.trim(); out.push({ el, label: h, group: title, more: '' }); return; }
        const first = el.firstElementChild;
        if (!first) return;
        const hint = first.querySelector('.hint');
        const label = [...first.childNodes].filter(n => n !== hint).map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
        if (label) out.push({ el, label, group: h && h !== title ? `${title} › ${h}` : title, more: hint ? hint.textContent : '' });
      });
    });
    return out;
  }
  function search(q) {
    const words = norm(q).split(' ');
    return index().map(x => {
      const l = norm(x.label), all = `${l} ${norm(x.group)} ${norm(x.more)}`;
      if (!words.every(w => all.includes(w))) return null;
      return { ...x, score: l.startsWith(words[0]) ? 0 : words.every(w => l.includes(w)) ? 1 : 2 };
    }).filter(Boolean).sort((a, b) => a.score - b.score).slice(0, 30);
  }
  function draw() {
    const q = inp.value.trim();
    side.classList.toggle('searching', !!q);
    box.innerHTML = '';
    found = q ? search(q) : [];
    at = 0;
    if (q && !found.length) {
      const d = document.createElement('div');
      d.className = 'nav-none'; d.textContent = T('Нічого не знайдено');
      box.appendChild(d);
    }
    found.forEach((x, i) => {
      const b = document.createElement('button');
      b.className = 'nav-res' + (i === 0 ? ' on' : '');
      b.textContent = x.label;
      if (x.group) { const sm = document.createElement('small'); sm.textContent = x.group; b.appendChild(sm); }
      b.addEventListener('click', () => go(x));
      box.appendChild(b);
    });
  }
  function go(x) {
    for (let d = x.el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    let el = x.el;                                 // параметр сховано — ведемо до перемикача, що його відкриває
    while (el.classList.contains('off-row') && el.previousElementSibling) el = el.previousElementSibling;
    const isSection = el.tagName === 'SECTION';
    const y = el.getBoundingClientRect().top - content.getBoundingClientRect().top + content.scrollTop;
    content.scrollTo({ top: y - (isSection ? 8 : content.clientHeight / 3), behavior: 'smooth' });
    if (isSection) return;
    el.classList.remove('found');
    void el.offsetWidth;                           // перезапуск анімації
    el.classList.add('found');
    setTimeout(() => el.classList.remove('found'), 2100);
  }
  function clear() { inp.value = ''; draw(); }
  inp.addEventListener('input', draw);
  inp.addEventListener('keydown', e => {
    if (e.key === 'Escape') { clear(); inp.blur(); }
    else if (e.key === 'Enter' && found[at]) go(found[at]);
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
      e.preventDefault();
      at = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length;
      [...box.children].forEach((b, i) => b.classList.toggle('on', i === at));
      box.children[at].scrollIntoView({ block: 'nearest' });
    }
  });
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.code === 'KeyF' && !document.querySelector('.modal:not(.hidden)')) { e.preventDefault(); inp.focus(); inp.select(); }
  });
})();
(() => {
  const sec = new URLSearchParams(location.search).get('section');
  if (sec) setTimeout(() => gotoSection(sec), 350);
})();

$('#coverOnline').addEventListener('change', e => myland.setSettings({ coverOnline: e.target.checked }));

$$q('#volTarget button').forEach(b => b.addEventListener('click', () => myland.setSettings({ volTarget: b.dataset.v })));
$('#capsIndicator').addEventListener('change', e => myland.setSettings({ capsIndicator: e.target.checked }));

// ───────── «Що нового» ─────────
// Нотатки з GitHub бувають HTML (фід оновлень) або Markdown (тіло релізу) — показуємо безпечно.
function mdToHtml(md) {
  const esc = x => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = x => esc(x)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?]|$)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const out = []; let list = null;
  for (const raw of String(md || '').replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    const li = line.match(/^\s*[-*+]\s+(.*)$/) || line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (li) { if (!list) { list = []; } list.push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (h) out.push(`<h${Math.min(4, h[1].length + 1)}>${inline(h[2])}</h${Math.min(4, h[1].length + 1)}>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}
function sanitize(html) {
  const ALLOWED = new Set(['P', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'STRONG', 'B', 'EM', 'I', 'CODE', 'PRE', 'A', 'BR', 'BLOCKQUOTE']);
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstChild;
  (function walk(node) {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 1) {
        if (!ALLOWED.has(ch.tagName)) {             // незнайомий тег — лишаємо лише вміст
          walk(ch);
          ch.replaceWith(...ch.childNodes);
          continue;
        }
        for (const a of [...ch.attributes]) {
          if (!(ch.tagName === 'A' && a.name === 'href' && /^https:\/\//.test(a.value))) ch.removeAttribute(a.name);
        }
        walk(ch);
      } else if (ch.nodeType !== 3) ch.remove();
    }
  })(root);
  return root.innerHTML;
}
let notesData = null;
async function openNotes(what) {
  $('#notesModal').classList.remove('hidden');
  $('#notesTitle').textContent = T('Що нового');
  $('#notesSub').textContent = T('Завантаження…');
  $('#notesBody').innerHTML = '';
  const d = await myland.updateNotes(what);
  notesData = d;
  const isNew = d && d.kind !== 'current';
  $('#notesTitle').textContent = T('Що нового у версії {v}', { v: d.version });
  $('#notesSub').textContent = isNew
    ? T('У вас версія {c}', { c: d.current }) + (d.kind === 'downloaded' ? ' · ' + T('оновлення завантажено') : '')
    : T('Встановлена версія');
  const html = d.notes ? sanitize(d.format === 'md' ? mdToHtml(d.notes) : d.notes) : '';
  $('#notesBody').innerHTML = html || `<div class="notes-empty"></div>`;
  if (!html) $('#notesBody .notes-empty').textContent = T('Опис цієї версії недоступний. Подивіться сторінку випусків на GitHub.');
  $('#notesInstall').classList.toggle('hidden', d.kind !== 'downloaded');
}
$('#notesBody').addEventListener('click', e => {
  const a = e.target.closest('a');
  if (a) { e.preventDefault(); if (/^https:\/\//.test(a.href)) myland.openUrl(a.href); }
});
$('#notesClose').addEventListener('click', () => $('#notesModal').classList.add('hidden'));
$('#notesModal').addEventListener('click', e => { if (e.target.id === 'notesModal') $('#notesModal').classList.add('hidden'); });
$('#notesInstall').addEventListener('click', () => myland.updateInstall());
$('#notesAll').addEventListener('click', async e => {
  e.preventDefault();
  const url = (notesData && notesData.url) || await myland.releasesUrl();
  if (url) myland.openUrl(url);
});
$('#updNotes').addEventListener('click', () => {
  const st = window.__updState || {};
  openNotes(['available', 'downloading', 'downloaded'].includes(st.status) ? 'update' : 'current');
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  $('#notesModal').classList.add('hidden');
  if (!verBusy) $('#verModal').classList.add('hidden');
});

// ───────── Календар ─────────
let calStatus = { feeds: [] };
const CAL_COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#f87171', '#22d3ee', '#fb923c'];
const calCfg = () => (state && state.settings.calendar) || { feeds: [], leadMin: 10, compactNext: true, compactWindow: 60 };
const saveCal = patch => myland.setSettings({ calendar: { ...calCfg(), ...patch } }).then(render);
const agoFmt = ms => new Date(ms).toLocaleString(I18N.locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function hideUrl(u) {
  try { const x = new URL(u.replace(/^webcal:/i, 'https:')); return x.host + (x.pathname.length > 18 ? x.pathname.slice(0, 18) + '…' : x.pathname); }
  catch { return u.slice(0, 40); }
}
function renderCalSettings() {
  const c = calCfg();
  const box = $('#calFeeds');
  box.innerHTML = '';
  if (!c.feeds.length) {
    const d = document.createElement('div');
    d.className = 'none';
    d.textContent = T('Календарів ще немає. Вставте посилання iCal нижче — як його знайти, розказано в інструкції.');
    box.appendChild(d);
  }
  c.feeds.forEach((f, i) => {
    const st = (calStatus.feeds || []).find(x => x.id === f.id) || {};
    const row = document.createElement('div');
    row.className = 'cal-feed';
    row.innerHTML = `<input type="color" title="${T('Колір')}"><div class="cf-text"><div class="cf-name"></div><div class="cf-sub"></div></div>
      <label class="switch" title="${T('Показувати')}"><input type="checkbox"><span></span></label>
      <button class="icon-x" title="${T('Видалити')}">×</button>`;
    const col = row.querySelector('input[type=color]');
    col.value = f.color;
    col.addEventListener('change', () => saveCal({ feeds: c.feeds.map(x => x.id === f.id ? { ...x, color: col.value } : x) }));
    row.querySelector('.cf-name').textContent = f.name || st.name || hideUrl(f.url);
    const sub = row.querySelector('.cf-sub');
    if (!f.enabled) { sub.textContent = T('Вимкнено'); }
    else if (st.error) { sub.textContent = T('Помилка: {e}', { e: st.error }); sub.className = 'cf-sub bad'; }
    else if (st.fetchedAt) { sub.textContent = T('Подій: {n} · оновлено {t}', { n: st.count, t: agoFmt(st.fetchedAt) }); sub.className = 'cf-sub ok'; }
    else sub.textContent = T('Завантаження…');
    sub.title = f.url.replace(/(private|secret)[^/]*/i, '…');
    const en = row.querySelector('.switch input');
    en.checked = f.enabled;
    en.addEventListener('change', () => saveCal({ feeds: c.feeds.map(x => x.id === f.id ? { ...x, enabled: en.checked } : x) }));
    const del = row.querySelector('.icon-x');
    del.addEventListener('click', () => {
      if (del.dataset.confirm !== '1') { del.dataset.confirm = '1'; del.textContent = T('Видалити?'); setTimeout(() => { del.dataset.confirm = ''; del.textContent = '×'; }, 2500); return; }
      saveCal({ feeds: c.feeds.filter(x => x.id !== f.id) });
    });
    box.appendChild(row);
  });
  if (document.activeElement !== $('#calLead')) $('#calLead').value = String(c.leadMin);
  $('#calCompact').checked = c.compactNext !== false;
  if (document.activeElement !== $('#calWindow')) $('#calWindow').value = c.compactWindow;
  $('#calWindowVal').textContent = T('{n} хв', { n: c.compactWindow });
  $('#calWindow').disabled = c.compactNext === false;
}
function calMsg(text, cls) {
  const m = $('#calAddMsg');
  m.textContent = text;
  m.className = 'cal-addmsg ' + (cls || '');
  m.classList.toggle('hidden', !text);
}
$('#calAddBtn').addEventListener('click', async () => {
  const url = $('#calUrl').value.trim();
  if (!url) { calMsg(T('Вставте посилання на календар'), 'bad'); $('#calUrl').focus(); return; }
  const c = calCfg();
  if (c.feeds.some(f => f.url === url)) { calMsg(T('Цей календар уже додано'), 'bad'); return; }
  const btn = $('#calAddBtn');
  btn.disabled = true;
  calMsg(T('Перевіряю посилання…'), '');
  const r = await myland.calTest(url);
  btn.disabled = false;
  if (!r.ok) { calMsg(T('Не вдалося відкрити календар: {e}', { e: r.error }), 'bad'); return; }
  const name = $('#calName').value.trim() || r.name || '';
  const color = CAL_COLORS[c.feeds.length % CAL_COLORS.length];
  await saveCal({ feeds: [...c.feeds, { id: 'c' + Date.now().toString(36), name, url, color, enabled: true }] });
  $('#calUrl').value = ''; $('#calName').value = '';
  calMsg(T('Додано: подій у календарі — {n}', { n: r.count }), 'ok');
  setTimeout(() => calMsg(''), 5000);
});
$('#calUrl').addEventListener('keydown', e => { if (e.key === 'Enter') $('#calAddBtn').click(); });
$('#calLead').addEventListener('change', e => saveCal({ leadMin: Number(e.target.value) }));
$('#calCompact').addEventListener('change', e => saveCal({ compactNext: e.target.checked }));
let calWinT;
$('#calWindow').addEventListener('input', e => {
  $('#calWindowVal').textContent = T('{n} хв', { n: e.target.value });
  clearTimeout(calWinT);
  calWinT = setTimeout(() => saveCal({ compactWindow: Number(e.target.value) }), 150);
});
$('#calRefresh').addEventListener('click', async () => {
  const b = $('#calRefresh');
  b.disabled = true; b.textContent = T('Оновлення…');
  calStatus = await myland.calRefresh();
  b.disabled = false; b.textContent = T('Оновити календарі');
  renderCalSettings();
});
myland.on('cal:state', p => { calStatus = p || calStatus; renderCalSettings(); });
myland.calGet().then(p => { calStatus = p || calStatus; renderCalSettings(); });

// ───────── Завантаження ─────────
let dlDefault = '';
myland.dlDefaultFolder().then(p => { dlDefault = p || ''; renderDlSettings(); });
const dlCfg = () => (state && state.settings.downloads) || { enabled: true, folders: [], history: true };
const saveDl = patch => myland.setSettings({ downloads: { ...dlCfg(), ...patch } }).then(render);
function renderDlSettings() {
  const d = dlCfg();
  $('#dlEnabled').checked = !!d.enabled;
  $('#dlHistory').checked = d.history !== false;
  const box = $('#dlFolders');
  box.innerHTML = '';
  const list = d.folders.length ? d.folders : [dlDefault];
  list.forEach(f => {
    const row = document.createElement('div');
    row.className = 'dl-folder';
    const sp = document.createElement('span');
    sp.textContent = f || T('Системна папка «Завантаження»');
    sp.title = f;
    row.appendChild(sp);
    if (!d.folders.length) {
      const em = document.createElement('em');
      em.textContent = T('за замовчуванням');
      row.appendChild(em);
    } else {
      const x = document.createElement('button');
      x.className = 'icon-x'; x.textContent = '×'; x.title = T('Не стежити');
      x.addEventListener('click', () => saveDl({ folders: d.folders.filter(p => p !== f) }));
      row.appendChild(x);
    }
    box.appendChild(row);
  });
}
$('#dlEnabled').addEventListener('change', e => saveDl({ enabled: e.target.checked }));
$('#dlHistory').addEventListener('change', e => saveDl({ history: e.target.checked }));
$('#dlAddFolder').addEventListener('click', async () => {
  const p = await myland.dlPickFolder();
  if (!p) return;
  const d = dlCfg();
  const base = d.folders.length ? d.folders : (dlDefault ? [dlDefault] : []);
  if (!base.includes(p)) saveDl({ folders: [...base, p] });
});

// ───────── Сповіщення: групування й лічильник ─────────
$('#nGroupByApp').addEventListener('change', e => myland.setSettings({ notifications: { groupByApp: e.target.checked } }));
$('#nCompactCounter').addEventListener('change', e => myland.setSettings({ notifications: { compactCounter: e.target.checked } }));

// ───────── Інші версії (відкат) ─────────
let verData = null, verBusy = null;
const verDate = d => d ? new Date(d).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
function renderPin() {
  const pin = state && state.settings.updatePin;
  $('#updUnpin').classList.toggle('hidden', !pin);
  $('#pinHint').textContent = pin
    ? T('Закріплено версію {v}: автооновлення вимкнено, доки ви не повернетесь до останньої.', { v: pin })
    : T('Якщо нова версія працює гірше, можна встановити будь-яку попередню. Налаштування, історія й Telegram збережуться.');
}
async function openVersions() {
  $('#verModal').classList.remove('hidden');
  $('#verSub').textContent = T('Завантаження списку…');
  $('#verList').innerHTML = '';
  verData = await myland.updateReleases();
  if (!verData.ok) {
    $('#verSub').textContent = T('Не вдалося отримати список: {e}', { e: verData.error });
    return;
  }
  $('#verSub').textContent = T('Встановлено {v}', { v: verData.current }) + (verData.pinned ? ' · ' + T('закріплено') : '');
  renderVersions();
}
function renderVersions() {
  const box = $('#verList');
  box.innerHTML = '';
  const list = verData.list || [];
  if (!list.length) { box.innerHTML = '<div class="modal-empty"></div>'; box.firstChild.textContent = T('Випусків ще немає'); return; }
  const latest = (list.find(r => !r.prerelease) || list[0]).version;
  list.forEach(r => {
    const cur = r.version === verData.current;
    const el = document.createElement('div');
    el.className = 'ver' + (cur ? ' cur' : '');
    el.innerHTML = `<div class="ver-head">
        <span class="ver-v"></span><span class="ver-date"></span>
        ${cur ? `<span class="ver-badge now">${T('встановлена')}</span>` : ''}
        ${r.version === latest ? `<span class="ver-badge last">${T('остання')}</span>` : ''}
        ${r.prerelease ? `<span class="ver-badge pre">${T('тестова')}</span>` : ''}
        <span class="sp"></span>
        <button class="ghost v-notes">${T('Що нового')}</button>
        ${cur ? '' : `<button class="ghost primary v-inst"></button>`}
      </div>
      <div class="ver-notes"></div>
      <div class="ver-warn"></div>
      <div class="ver-prog"><i></i></div>
      <div class="ver-msg"></div>`;
    el.querySelector('.ver-v').textContent = r.version;
    el.querySelector('.ver-date').textContent = verDate(r.date);
    const notes = el.querySelector('.ver-notes');
    notes.innerHTML = r.notes ? sanitize(mdToHtml(r.notes)) : '';
    if (!r.notes) notes.textContent = T('Опис цієї версії недоступний.');
    el.querySelector('.v-notes').addEventListener('click', () => el.classList.toggle('open'));
    notes.addEventListener('click', e => {
      const a = e.target.closest('a');
      if (a) { e.preventDefault(); if (/^https:\/\//.test(a.href)) myland.openUrl(a.href); }
    });
    const btn = el.querySelector('.v-inst');
    if (btn) {
      const older = verCmpUi(r.version, verData.current) < 0;
      btn.textContent = older ? T('Повернутися') : T('Встановити');
      const warn = el.querySelector('.ver-warn');
      warn.textContent = older
        ? (r.canPin
          ? T('Atoll закриється, встановить версію {v} і запуститься знову. Автооновлення буде вимкнено, доки ви не натиснете «Повернутися до останньої». Натисніть ще раз, щоб підтвердити.', { v: r.version })
          : T('Atoll закриється, встановить версію {v} і запуститься знову. Увага: ця версія ще не вміє закріплюватись — після наступного виходу з Atoll вона сама оновиться до останньої. Натисніть ще раз, щоб підтвердити.', { v: r.version }))
        : T('Atoll закриється, встановить версію {v} і запуститься знову. Натисніть ще раз, щоб підтвердити.', { v: r.version });
      btn.addEventListener('click', async () => {
        if (verBusy) return;
        if (!el.classList.contains('confirm')) {
          box.querySelectorAll('.ver.confirm').forEach(x => x.classList.remove('confirm'));
          el.classList.add('confirm');
          btn.textContent = T('Так, встановити {v}', { v: r.version });
          return;
        }
        verBusy = r.version;
        el.classList.remove('confirm');
        el.classList.add('busy');
        box.querySelectorAll('.v-inst').forEach(b => { b.disabled = true; });
        el.querySelector('.ver-msg').textContent = T('Завантаження інсталятора…');
        const res = await myland.updateInstallVersion(r.version);
        if (!res.ok) {
          verBusy = null;
          el.classList.remove('busy');
          box.querySelectorAll('.v-inst').forEach(b => { b.disabled = false; });
          btn.textContent = older ? T('Повернутися') : T('Встановити');
          const m = el.querySelector('.ver-msg');
          m.textContent = T('Помилка: {e}', { e: res.error });
          m.className = 'ver-msg bad';
        }
      });
    }
    el.dataset.v = r.version;
    box.appendChild(el);
  });
}
function verCmpUi(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}
myland.on('update:rollback', p => {
  const el = $(`#verList .ver[data-v="${CSS.escape(p.version)}"]`);
  if (!el) return;
  el.querySelector('.ver-prog i').style.width = (p.percent || 0) + '%';
  el.querySelector('.ver-msg').textContent = p.phase === 'install'
    ? T('Встановлення… Atoll зараз закриється й запуститься знову')
    : T('Завантаження інсталятора: {p}%', { p: p.percent || 0 });
});
$('#updVersions').addEventListener('click', openVersions);
$('#verClose').addEventListener('click', () => { if (!verBusy) $('#verModal').classList.add('hidden'); });
$('#verModal').addEventListener('click', e => { if (e.target.id === 'verModal' && !verBusy) $('#verModal').classList.add('hidden'); });
$('#verAll').addEventListener('click', async e => { e.preventDefault(); const u = await myland.releasesUrl(); if (u) myland.openUrl(u); });
$('#updUnpin').addEventListener('click', async () => {
  const b = $('#updUnpin');
  b.disabled = true;
  renderUpdate(await myland.updateUnpin());
  render(await myland.getSettings());
  b.disabled = false;
});
$('#eqReactive').addEventListener('change', e => myland.setSettings({ eqReactive: e.target.checked }));
// мініатюри еквалайзера рухаються, лише поки їх видно
new IntersectionObserver(es => $('#eqStyle').classList.toggle('seen', es[es.length - 1].isIntersecting)).observe($('#eqStyle'));
document.querySelectorAll('#eqStyle button').forEach(b =>
  b.addEventListener('click', async () => render(await myland.setSettings({ eqStyle: b.dataset.v }))));

// ───────── Віджети ─────────
let fxInfo = { all: [] }, shotDefault = '';
const W = k => (state && state.settings[k]) || {};
const saveW = (k, patch) => myland.setSettings({ [k]: { ...W(k), ...patch } }).then(render);
// параметри вимкненого віджета не показуємо
const dependent = (on, ...ids) => ids.forEach(id => $(id).closest('.row').classList.toggle('off-row', !on));
function renderWidgetSettings() {
  if (!state) return;
  const L = W('lyrics'), S = W('shots'), P = W('privacy'), B = W('bluetooth'), O = W('osd'), F = W('fx');
  $('#wLyr').checked = !!L.enabled; $('#wLyrCompact').checked = !!L.compact; dependent(L.enabled, '#wLyrCompact');
  $('#wShots').checked = !!S.enabled;
  $('#wShotFolder').textContent = S.folder || shotDefault || T('Зображення\\Screenshots');
  dependent(S.enabled, '#wShotFolder');
  $('#wShotReset').classList.toggle('hidden', !S.folder);
  $('#wPriv').checked = !!P.enabled; $('#wPrivToast').checked = !!P.toast; dependent(P.enabled, '#wPrivToast');
  $('#wBt').checked = !!B.enabled; $('#wBtToast').checked = !!B.toast; dependent(B.enabled, '#wBtToast', '#wBtLow');
  if (document.activeElement !== $('#wBtLow')) $('#wBtLow').value = B.lowAt || 15;
  $('#wBtLowVal').textContent = (B.lowAt || 15) + '%';
  $('#wOsdVol').checked = !!O.volume; $('#wOsdBr').checked = !!O.brightness; $('#wOsdHide').checked = !!O.hideNative;
  dependent(O.volume, '#wOsdHide');
  $('#wFx').checked = !!F.enabled; dependent(F.enabled, '#wFxBase', '#wFxCompact', '#wFxSearch');
  const C = W('clipboard');
  $('#wClip').checked = !!C.enabled; $('#wClipPersist').checked = !!C.persist; dependent(C.enabled, '#wClipPersist');
  renderFxSettings();
  renderAlertSettings();
}
function renderFxSettings() {
  const F = W('fx');
  const all = fxInfo.all && fxInfo.all.length ? fxInfo.all : [{ cc: 'UAH', name: T('Українська гривня') }, ...(F.list || []).map(cc => ({ cc, name: cc }))];
  const base = $('#wFxBase');
  if (document.activeElement !== base) {
    base.innerHTML = '';
    for (const c of all) { const o = document.createElement('option'); o.value = c.cc; o.textContent = `${c.cc} — ${c.name}`; base.appendChild(o); }
    base.value = F.base || 'UAH';
  }
  const cmp = $('#wFxCompact');
  if (document.activeElement !== cmp) {
    cmp.innerHTML = '';
    const none = document.createElement('option'); none.value = ''; none.textContent = T('Не показувати'); cmp.appendChild(none);
    for (const cc of F.list || []) { const o = document.createElement('option'); o.value = cc; o.textContent = cc; cmp.appendChild(o); }
    cmp.value = F.compact || '';
  }
  const q = $('#wFxSearch').value.trim().toLowerCase();
  const box = $('#wFxChips');
  box.innerHTML = '';
  const list = F.list || [];
  // вибрані — першими, далі решта за пошуком
  const sorted = [...all.filter(c => list.includes(c.cc)).sort((a, b) => list.indexOf(a.cc) - list.indexOf(b.cc)), ...all.filter(c => !list.includes(c.cc))];
  for (const c of sorted) {
    if (c.cc === (F.base || 'UAH')) continue;
    if (q && !c.cc.toLowerCase().includes(q) && !String(c.name).toLowerCase().includes(q)) continue;
    const b = document.createElement('button');
    b.className = 'fx-chip' + (list.includes(c.cc) ? ' on' : '');
    b.innerHTML = '<b></b><span></span>';
    b.querySelector('b').textContent = c.cc;
    b.querySelector('span').textContent = c.name;
    b.addEventListener('click', () => {
      const cur = W('fx').list || [];
      let next = cur.includes(c.cc) ? cur.filter(x => x !== c.cc) : [...cur, c.cc];
      if (next.length > 12) { $('#wFxHint').textContent = T('Можна вибрати до 12 валют'); return; }
      const compact = next.includes(W('fx').compact) ? W('fx').compact : (W('fx').compact ? next[0] || '' : '');
      saveW('fx', { list: next, compact });
    });
    box.appendChild(b);
  }
}
const bindW = (id, key, field) => $(id).addEventListener('change', e => saveW(key, { [field]: e.target.checked }));
bindW('#wLyr', 'lyrics', 'enabled'); bindW('#wLyrCompact', 'lyrics', 'compact');
bindW('#wShots', 'shots', 'enabled');
bindW('#wPriv', 'privacy', 'enabled'); bindW('#wPrivToast', 'privacy', 'toast');
bindW('#wBt', 'bluetooth', 'enabled'); bindW('#wBtToast', 'bluetooth', 'toast');
bindW('#wOsdVol', 'osd', 'volume'); bindW('#wOsdBr', 'osd', 'brightness'); bindW('#wOsdHide', 'osd', 'hideNative');
bindW('#wFx', 'fx', 'enabled');
bindW('#wClip', 'clipboard', 'enabled'); bindW('#wClipPersist', 'clipboard', 'persist');
let btLowT;
$('#wBtLow').addEventListener('input', e => {
  $('#wBtLowVal').textContent = e.target.value + '%';
  clearTimeout(btLowT); btLowT = setTimeout(() => saveW('bluetooth', { lowAt: Number(e.target.value) }), 200);
});
$('#wShotPick').addEventListener('click', async () => { const f = await myland.shotPickFolder(); if (f) saveW('shots', { folder: f }); });
$('#wShotReset').addEventListener('click', () => saveW('shots', { folder: '' }));
$('#wFxBase').addEventListener('change', e => {
  const base = e.target.value, F = W('fx');
  saveW('fx', { base, list: (F.list || []).filter(x => x !== base), compact: F.compact === base ? '' : F.compact });
});
$('#wFxCompact').addEventListener('change', e => saveW('fx', { compact: e.target.value }));
$('#wFxSearch').addEventListener('input', renderFxSettings);
myland.on('fx:state', p => { fxInfo = p || fxInfo; renderFxSettings(); });
myland.fxGet().then(p => { fxInfo = p || fxInfo; renderFxSettings(); });
myland.shotDefaultFolder().then(p => { shotDefault = p || ''; renderWidgetSettings(); });

// ───────── Повітряна тривога ─────────
let alInfo = null;
// райони області в список; false — вибирати нема з чого (Київ, Севастополь)
function fillRaions(sel, region, value = '') {
  const list = (alInfo.regions.find(r => r.id === region) || { raions: [] }).raions;
  sel.replaceChildren(new Option(T('Уся область'), ''), ...list.map(r => new Option(r.name, r.id)));
  sel.value = value;
  sel.classList.toggle('hidden', !list.length);
  return list.length > 0;
}
function renderExtra(A) {
  const extra = A.extra || [], s = alInfo.state || {};
  $('#alExtra').replaceChildren(...extra.map((e, i) => {
    const row = document.createElement('div'); row.className = 'row';
    const name = document.createElement('div'), hint = document.createElement('div');
    const w = (s.watch || []).find(x => !x.main && x.region === e.region && x.raion === e.raion);
    const reg = alInfo.regions.find(r => r.id === e.region) || { name: '', raions: [] };
    const raion = reg.raions.find(r => r.id === e.raion);
    name.textContent = raion ? raion.name : reg.name;
    hint.className = 'hint';
    hint.textContent = [raion ? reg.name : '', w && s.enabled && s.map ? (w.active ? (w.yellow ? T('Жовтий рівень') : w.partial ? T('Тривога частково') : T('Тривога')) : T('Тривоги немає')) : ''].filter(Boolean).join(' · ');
    name.appendChild(hint);
    const ctl = document.createElement('div'); ctl.className = 'al-ctl';
    const lbl = document.createElement('span'); lbl.textContent = T('Звук');
    const sw = document.createElement('label'); sw.className = 'switch';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!e.sound; cb.setAttribute('aria-label', T('Звук'));
    cb.addEventListener('change', () => saveAl({ extra: extra.map((x, j) => (j === i ? { ...x, sound: cb.checked } : x)) }));
    sw.append(cb, document.createElement('span'));
    const del = document.createElement('button'); del.className = 'ghost'; del.textContent = T('Прибрати');
    del.addEventListener('click', () => saveAl({ extra: extra.filter((x, j) => j !== i) }));
    ctl.append(lbl, sw, del);
    row.append(name, ctl);
    return row;
  }));
  $('#alAddRow').classList.toggle('hidden', extra.length >= 5);
  $('#alAdd').disabled = !A.region || !$('#alAddRegion').value;
  $('#alAdd').title = A.region ? '' : T('Спершу виберіть свою область');
}
function renderAlertSettings() {
  if (!state || !alInfo) return;
  const A = W('alert');
  const sel = $('#alRegion'), addSel = $('#alAddRegion');
  if (!sel.options.length) {
    for (const x of [sel, addSel]) {
      x.add(new Option(T('Виберіть область'), ''));
      alInfo.regions.forEach(r => x.add(new Option(r.name, r.id)));
    }
    fillRaions($('#alAddRaion'), '');
  }
  if (document.activeElement !== sel) sel.value = A.region || '';
  if (document.activeElement !== $('#alRaion')) $('#alRaionRow').classList.toggle('hidden', !fillRaions($('#alRaion'), A.region, A.raion));
  $('#alYellow').value = A.yellow || 'soft';
  renderExtra(A);
  $('#alEnabled').checked = !!A.enabled;
  $('#alPartial').checked = A.partial !== false;
  $('#alGlow').checked = A.glow !== false;
  $('#alSound').checked = !!A.sound;
  $('#sec-alert').classList.toggle('unavailable', !alInfo.available);
  $('#alUnavail').classList.toggle('hidden', !!alInfo.available);
  $('#alSoon').classList.toggle('hidden', !!alInfo.available);

  const st = alInfo.status || {}, s = alInfo.state || {};
  let text, cls = '';
  if (st.code === 'unavailable') text = T('Тимчасово недоступно');
  else if (!A.enabled) text = T('Вимкнено');
  else if (!A.region) text = T('Виберіть область');
  else if (st.code === 'error') { text = st.error; cls = 'err'; }
  else if (st.code === 'ok') {
    text = s.active ? s.yellow ? T('Зараз: жовтий рівень — {r}', { r: s.regionName }) : (s.partial ? T('Зараз: тривога частково — {r}', { r: s.regionName }) : T('Зараз: тривога — {r}', { r: s.regionName }))
      : T('Зараз тривоги немає — {r}', { r: s.regionName });
    cls = s.active ? 'busy' : 'online';
  } else { text = T('Перевірка…'); cls = 'busy'; }
  $('#alStatus').textContent = text;
  $('#alDot').className = 'sdot ' + cls;
}
const saveAl = patch => saveW('alert', patch);
$('#alEnabled').addEventListener('change', e => saveAl({ enabled: e.target.checked }));
$('#alRegion').addEventListener('change', e => {
  e.target.blur();                                   // інакше список районів не оновиться, поки фокус тут
  saveAl({ region: e.target.value, raion: '', enabled: e.target.value ? true : W('alert').enabled });
});
$('#alRaion').addEventListener('change', e => saveAl({ raion: e.target.value }));
$('#alYellow').addEventListener('change', e => saveAl({ yellow: e.target.value }));
$('#alAddRegion').addEventListener('change', e => { fillRaions($('#alAddRaion'), e.target.value); renderExtra(W('alert')); });
$('#alAdd').addEventListener('click', () => {
  const extra = [...(W('alert').extra || []), { region: $('#alAddRegion').value, raion: $('#alAddRaion').value, sound: false }];
  $('#alAddRegion').value = ''; fillRaions($('#alAddRaion'), '');
  saveAl({ extra });
});
$('#alPartial').addEventListener('change', e => saveAl({ partial: e.target.checked }));
$('#alGlow').addEventListener('change', e => saveAl({ glow: e.target.checked }));
$('#alSound').addEventListener('change', e => saveAl({ sound: e.target.checked }));
myland.on('alert:info', p => { alInfo = p || alInfo; renderAlertSettings(); });
myland.alertInfo().then(p => { alInfo = p; renderAlertSettings(); });

// ───────── Погода: увімкнути / вимкнути ─────────
$('#weatherOn').addEventListener('change', async e => render(await myland.setSettings({ weatherEnabled: e.target.checked })));

// ───────── Майстер першого запуску ─────────
let welStep = 1;
const welSteps = () => (alInfo && alInfo.available === false ? 2 : 3);     // без сервера тривог третій крок зайвий
// область за вибраним містом: Open-Meteo віддає її українською
function regionOfCity(c) {
  const a = String((c && c.admin) || '').toLowerCase();       // «Львівська Область», «Місто Київ», «Республіка Крим»
  if (!alInfo || !a || c.country !== 'Україна') return '';
  const hit = alInfo.regions.find(r => {
    const n = r.uk.toLowerCase();
    if (a.startsWith('місто ')) return n === 'м. ' + a.slice(6);
    return a.includes('крим') ? n.includes('крим') : n.split(' ')[0] === a.split(' ')[0];
  });
  return hit ? hit.id : '';
}
function openWelcome(step) {
  welStep = Math.min(step, welSteps());
  sessionStorage.setItem('welcome', welStep);      // зміна мови перезавантажує вікно — повертаємось на той самий крок
  $('#welModal').classList.remove('hidden');
  $$q('.wel-step').forEach(d => d.classList.toggle('hidden', Number(d.dataset.step) !== welStep));
  $$q('#welDots i').forEach((d, i) => { d.classList.toggle('on', i < welStep); d.classList.toggle('hidden', i >= welSteps()); });
  $('#welBack').classList.toggle('hidden', welStep === 1);
  $('#welNext').textContent = welStep === welSteps() ? T('Готово') : T('Далі');
  $$q('#welLangs button').forEach(b => b.classList.toggle('sel', b.dataset.id === I18N.getLang()));
  if (state) $('#welCityNow').textContent = T('Зараз: {c}', { c: state.settings.city.name });
  const sel = $('#welRegion');
  if (alInfo && !sel.options.length) {
    sel.add(new Option(T('Не стежити'), ''));
    alInfo.regions.forEach(r => sel.add(new Option(r.name, r.id)));
  }
}
async function closeWelcome() {
  sessionStorage.removeItem('welcome');
  $('#welModal').classList.add('hidden');
  render(await myland.setSettings({ onboarded: true }));
}
I18N.LANGS.forEach(l => {
  const b = document.createElement('button');
  b.dataset.id = l.id; b.textContent = l.name;
  b.addEventListener('click', () => { if (l.id !== I18N.getLang()) myland.setSettings({ uiLang: l.id }); });
  $('#welLangs').appendChild(b);
});
citySearch($('#welCity'), $('#welResults'), c => {
  $('#welCityNow').textContent = T('Зараз: {c}', { c: c.name });
  $('#welRegion').value = regionOfCity(c);
});
$('#welSkip').addEventListener('click', closeWelcome);
$('#welBack').addEventListener('click', () => openWelcome(welStep - 1));
$('#welNext').addEventListener('click', async () => {
  if (welStep < welSteps()) { openWelcome(welStep + 1); return; }
  const region = welSteps() === 3 ? $('#welRegion').value : '';
  if (region) await saveAl({ region, raion: '', enabled: true });
  closeWelcome();
});
if (sessionStorage.getItem('welcome')) {
  Promise.all([myland.getSettings(), myland.alertInfo()]).then(() => setTimeout(() => openWelcome(Number(sessionStorage.getItem('welcome')) || 1)));
}
