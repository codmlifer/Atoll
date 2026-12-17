'use strict';
// Оновлення Atoll через GitHub Releases (electron-updater).
// Працює лише у зібраному (встановленому) застосунку, якщо в package.json → build.publish
// вказано справжній репозиторій GitHub. У режимі розробки (npm start) — вимкнено.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, net } = require('electron');

// Версії, що вже вміють «закріплення»: після відкату на старішу Atoll не оновлюється сам назад
const PIN_SUPPORT_FROM = '1.4.0';

let autoUpdater = null;
let state = { status: 'idle' };
let hooks = { log() {}, onState() {}, onNotify() {}, getPinned: () => null, setPinned() {} };
let info = null;   // { version, notes, format: 'html'|'md', date } — опис доступної версії
let timer = null;

function setState(s) {
  state = s;
  hooks.onState(state);
}

// Нотатки релізу від electron-updater: рядок (HTML з GitHub) або масив { version, note }
function notesFrom(i) {
  const rn = i && i.releaseNotes;
  if (!rn) return '';
  if (typeof rn === 'string') return rn;
  if (Array.isArray(rn)) return rn.map(x => (x.version ? `<h3>${x.version}</h3>` : '') + (x.note || '')).join('');
  return '';
}

// Власник і репозиторій з app-update.yml — для запиту нотаток поточної версії
function getRepo() {
  try {
    const txt = fs.readFileSync(path.join(process.resourcesPath || '', 'app-update.yml'), 'utf8');
    const owner = (txt.match(/^owner:\s*(.+)$/m) || [])[1];
    const repo = (txt.match(/^repo:\s*(.+)$/m) || [])[1];
    if (owner && repo && !/YOUR_GITHUB_USERNAME/.test(owner)) return { owner: owner.trim(), repo: repo.trim() };
  } catch {}
  return null;
}

function isConfigured() {
  // electron-builder кладе publish-конфіг у resources/app-update.yml
  const f = path.join(process.resourcesPath || '', 'app-update.yml');
  try {
    const txt = fs.readFileSync(f, 'utf8');
    return !/YOUR_GITHUB_USERNAME/.test(txt);
  } catch { return false; }
}

function init(h) {
  hooks = { ...hooks, ...h };
  if (!app.isPackaged) { setState({ status: 'dev' }); return; }
  if (!isConfigured()) { setState({ status: 'not-configured' }); return; }
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    setState({ status: 'unavailable', error: e.message });
    return;
  }

  autoUpdater.logger = {
    info: m => hooks.log('updater:', m),
    warn: m => hooks.log('updater [warn]:', m),
    error: m => hooks.log('updater [error]:', m),
    debug: () => {}
  };
  // Закріплена версія (після відкату): перевіряємо, але нічого не завантажуємо й не ставимо
  let pin = hooks.getPinned();
  if (pin && pin !== app.getVersion()) { hooks.setPinned(null); pin = null; }   // встановили іншу версію вручну
  autoUpdater.autoDownload = !pin;           // завантажуємо у фоні
  autoUpdater.autoInstallOnAppQuit = !pin;   // встановиться під час наступного виходу

  autoUpdater.on('checking-for-update', () => setState({ status: 'checking' }));
  autoUpdater.on('update-available', i => {
    info = { version: i.version, notes: notesFrom(i), format: 'html', date: i.releaseDate || null };
    if (hooks.getPinned()) {                 // закріплено — лише повідомляємо в налаштуваннях
      setState({ status: 'pinned-available', version: i.version, pinned: hooks.getPinned() });
      return;
    }
    setState({ status: 'available', version: i.version });
    hooks.onNotify({ kind: 'available', version: i.version });
  });
  autoUpdater.on('update-not-available', () => setState(hooks.getPinned()
    ? { status: 'pinned', pinned: hooks.getPinned(), checkedAt: Date.now() }
    : { status: 'latest', checkedAt: Date.now() }));
  autoUpdater.on('download-progress', p => setState({ status: 'downloading', percent: Math.round(p.percent || 0), version: state.version }));
  autoUpdater.on('update-downloaded', i => {
    if (!info || info.version !== i.version) info = { version: i.version, notes: notesFrom(i), format: 'html', date: i.releaseDate || null };
    else if (!info.notes) info.notes = notesFrom(i);
    setState({ status: 'downloaded', version: i.version });
    hooks.onNotify({ kind: 'downloaded', version: i.version });
  });
  autoUpdater.on('error', e => setState({ status: 'error', error: String((e && e.message) || e).split('\n')[0] }));

  // перевірка при кожному запуску (через кілька секунд, щоб не гальмувати старт), далі — кожні 6 годин
  setTimeout(check, 8 * 1000);
  timer = setInterval(check, 6 * 60 * 60 * 1000);
}

async function check() {
  if (!autoUpdater) return state;
  try { await autoUpdater.checkForUpdates(); } catch (e) { setState({ status: 'error', error: e.message }); }
  return state;
}

// ───────── Список випусків і відкат ─────────
const verCmp = (a, b) => {
  const pa = String(a).split(/[.-]/).map(n => parseInt(n, 10) || 0), pb = String(b).split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
let relCache = null;
async function listReleases() {
  if (relCache && Date.now() - relCache.at < 10 * 60 * 1000) return relCache.list;
  const repo = getRepo();
  if (!repo) throw new Error('Оновлення не налаштовано (немає app-update.yml)');
  const res = await net.fetch(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases?per_page=50`,
    { headers: { 'User-Agent': 'Atoll', Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error('GitHub відповів ' + res.status + (res.status === 403 ? ' (ліміт запитів, спробуйте за годину)' : ''));
  const arr = await res.json();
  const list = arr.filter(r => !r.draft).map(r => {
    const exe = (r.assets || []).find(a => /\.exe$/i.test(a.name));
    const yml = (r.assets || []).find(a => /^latest\.yml$/i.test(a.name));
    const version = String(r.tag_name || r.name || '').replace(/^v/i, '');
    return {
      version, name: r.name || version, date: r.published_at || r.created_at, notes: r.body || '', url: r.html_url,
      prerelease: !!r.prerelease,
      exe: exe ? { name: exe.name, url: exe.browser_download_url, size: exe.size } : null,
      yml: yml ? yml.browser_download_url : null,
      canPin: verCmp(version, PIN_SUPPORT_FROM) >= 0
    };
  }).filter(r => /^\d+\.\d+\.\d+/.test(r.version) && r.exe)
    .sort((a, b) => verCmp(b.version, a.version));
  relCache = { at: Date.now(), list };
  return list;
}

// sha512 інсталятора з latest.yml цього випуску
async function expectedSha(rel) {
  if (!rel.yml) return null;
  const res = await net.fetch(rel.yml, { headers: { 'User-Agent': 'Atoll' } });
  if (!res.ok) return null;
  const txt = await res.text();
  // спершу запис саме для нашого файлу, інакше — загальний sha512
  const block = txt.split(/\n\s*-\s+url:/).find(b => b.includes(rel.exe.name));
  const m = /sha512:\s*(\S+)/.exec(block || '') || /^sha512:\s*(\S+)/m.exec(txt);
  return m ? m[1].trim() : null;
}

async function installVersion(version, onProgress) {
  const list = await listReleases();
  const rel = list.find(r => r.version === version);
  if (!rel) throw new Error('Версію ' + version + ' не знайдено на GitHub');
  if (rel.version === app.getVersion()) throw new Error('Ця версія вже встановлена');
  onProgress({ phase: 'download', percent: 0 });

  const sha = await expectedSha(rel);
  const dir = path.join(app.getPath('temp'), 'atoll-rollback');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, rel.exe.name.replace(/[^\w.-]/g, '_'));
  const res = await net.fetch(rel.exe.url, { headers: { 'User-Agent': 'Atoll' } });
  if (!res.ok || !res.body) throw new Error('Не вдалося завантажити інсталятор: ' + res.status);
  const total = Number(res.headers.get('content-length')) || rel.exe.size || 0;
  const hash = crypto.createHash('sha512');
  const out = fs.createWriteStream(file);
  let got = 0, lastPct = -1;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      hash.update(buf);
      if (!out.write(buf)) await new Promise(r => out.once('drain', r));
      got += buf.length;
      const pct = total ? Math.floor(got / total * 100) : 0;
      if (pct !== lastPct) { lastPct = pct; onProgress({ phase: 'download', percent: pct }); }
    }
  } finally {
    await new Promise(r => out.end(r));
  }
  if (total && got !== total) throw new Error('Файл завантажено не повністю');
  const digest = hash.digest('base64');
  if (sha && digest !== sha) {
    try { fs.unlinkSync(file); } catch {}
    throw new Error('Контрольна сума інсталятора не збігається — файл пошкоджено');
  }
  hooks.log('відкат: інсталятор', rel.exe.name, sha ? 'перевірено (sha512)' : 'без контрольної суми');

  // Закріплюємо версію, щоб автооновлення не повернуло новішу (працює з версії PIN_SUPPORT_FROM)
  hooks.setPinned(version);
  if (autoUpdater) { autoUpdater.autoInstallOnAppQuit = false; autoUpdater.autoDownload = false; }
  onProgress({ phase: 'install', percent: 100 });
  // Тихе встановлення (як при звичайному оновленні) з автоматичним запуском після нього
  const child = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
  child.unref();
  setTimeout(() => app.quit(), 400);
  return true;
}

async function unpinAndUpdate() {
  hooks.setPinned(null);
  if (!autoUpdater) return state;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  return check();
}

function install() {
  if (autoUpdater && state.status === 'downloaded') autoUpdater.quitAndInstall(false, true);
}

module.exports = { init, check, install, getState: () => state, getInfo: () => info, getRepo, listReleases, installVersion, unpinAndUpdate, PIN_SUPPORT_FROM };
