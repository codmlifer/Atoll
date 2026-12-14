'use strict';
// Оновлення Atoll через GitHub Releases (electron-updater).
// Працює лише у зібраному (встановленому) застосунку, якщо в package.json → build.publish
// вказано справжній репозиторій GitHub. У режимі розробки (npm start) — вимкнено.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let autoUpdater = null;
let state = { status: 'idle' };
let hooks = { log() {}, onState() {}, onNotify() {} };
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
  autoUpdater.autoDownload = true;           // завантажуємо у фоні
  autoUpdater.autoInstallOnAppQuit = true;   // встановиться під час наступного виходу

  autoUpdater.on('checking-for-update', () => setState({ status: 'checking' }));
  autoUpdater.on('update-available', i => {
    info = { version: i.version, notes: notesFrom(i), format: 'html', date: i.releaseDate || null };
    setState({ status: 'available', version: i.version });
    hooks.onNotify({ kind: 'available', version: i.version });
  });
  autoUpdater.on('update-not-available', () => setState({ status: 'latest', checkedAt: Date.now() }));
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

function install() {
  if (autoUpdater && state.status === 'downloaded') autoUpdater.quitAndInstall(false, true);
}

module.exports = { init, check, install, getState: () => state, getInfo: () => info, getRepo };
