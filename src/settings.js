'use strict';
const I18N = window.ATOLL_I18N;
const T = I18N.t;
I18N.translateDom(document.body);
const $ = s => document.querySelector(s);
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
  $('#autoStart').checked = !!s.autoStart;
  if (document.activeElement !== $('#offset')) $('#offset').value = s.offsetY;
  $('#offsetVal').textContent = `${s.offsetY} px`;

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

let searchT;
$('#city').addEventListener('input', e => {
  clearTimeout(searchT);
  const q = e.target.value;
  searchT = setTimeout(async () => {
    const list = await myland.searchCity(q);
    const box = $('#results');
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
        $('#city').value = '';
        render(await myland.setSettings({ city: r }));
      });
      box.appendChild(d);
    });
  }, 350);
});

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
  error: 'Помилка: {e}'
};
function renderUpdate(st) {
  st = st || { status: 'idle' };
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
    { n: 'Open-Meteo', v: null, d: T('Погода й пошук міст · Weather data by Open-Meteo.com'), l: 'CC BY 4.0', u: 'https://open-meteo.com/' },
    { n: 'Windows Runtime', v: null, d: T('Керування медіа (SMTC) і читання сповіщень (UserNotificationListener) через PowerShell'), l: 'Windows', u: null },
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
