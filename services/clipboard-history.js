'use strict';
// Історія буфера обміну (лише текст; зображення показує віджет скріншотів).
// Вимкнена за замовчуванням. Пропускає вміст, який програми позначили як приватний
// (менеджери паролів ставлять формати ExcludeClipboardContentFromMonitorProcessing /
// CanIncludeInClipboardHistory — це перевіряє native/bridge.ps1). Між запусками зберігається
// лише за бажанням користувача й лише зашифрованою (safeStorage).
const path = require('path');
const fs = require('fs');
const { app, ipcMain, clipboard, safeStorage } = require('electron');

const MAX_ITEMS = 30;           // без закріплених
const MAX_PINNED = 20;
const MAX_LEN = 20000;          // довші тексти не зберігаємо
const PREVIEW = 300;

/** ctx: { getSettings(), send(channel, data), log(...a) } */
function create(ctx) {
  const { send, log } = ctx;
  const S = () => ctx.getSettings().clipboard;
  const file = () => path.join(app.getPath('userData'), 'clipboard-history.bin');
  let items = [];               // { id, text, at, pinned }
  let saveTimer = null;

  function load() {
    if (!S().enabled || !S().persist) return;
    try {
      if (!fs.existsSync(file()) || !safeStorage.isEncryptionAvailable()) return;
      const list = JSON.parse(safeStorage.decryptString(fs.readFileSync(file())));
      if (Array.isArray(list)) items = list.filter(x => x && typeof x.text === 'string').slice(0, MAX_ITEMS + MAX_PINNED);
    } catch (e) { log('буфер обміну: не вдалося прочитати історію', e.message); }
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        if (!S().enabled || !S().persist || !items.length) { fs.rmSync(file(), { force: true }); return; }
        if (!safeStorage.isEncryptionAvailable()) return;
        fs.writeFileSync(file(), safeStorage.encryptString(JSON.stringify(items)));
      } catch (e) { log('буфер обміну: не вдалося зберегти історію', e.message); }
    }, 500);
  }

  function payload() {
    return {
      enabled: !!S().enabled,
      items: items.map(x => ({ id: x.id, text: x.text.slice(0, PREVIEW), len: x.text.length, at: x.at, pinned: !!x.pinned }))
    };
  }
  const broadcast = () => send('clip:state', payload());

  function trim() {
    const pinned = items.filter(x => x.pinned).slice(0, MAX_PINNED);
    const rest = items.filter(x => !x.pinned).slice(0, MAX_ITEMS);
    items = [...pinned, ...rest];     // порядок усередині — від найсвіжішого
  }

  // викликається, коли в буфері з'явився новий текст (не приватний)
  function onText() {
    if (!S().enabled) return;
    let text = '';
    try { text = clipboard.readText(); } catch { return; }
    if (!text || !text.trim() || text.length > MAX_LEN) return;
    const old = items.find(x => x.text === text);
    if (old) {                          // уже є — переносимо нагору
      items = items.filter(x => x !== old);
      old.at = Date.now();
      items.unshift(old);
    } else items.unshift({ id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text, at: Date.now(), pinned: false });
    trim();
    save();
    broadcast();
  }

  function clean(c) {
    if (!('clipboard' in c)) return;
    const v = { ...S(), ...(c.clipboard || {}) };
    c.clipboard = { enabled: !!v.enabled, persist: !!v.persist };
  }
  function after(c) {
    if (!('clipboard' in c)) return;
    if (!S().enabled) items = [];           // вимкнули — забуваємо все
    save();
    broadcast();
  }

  const find = id => items.find(x => x.id === String(id));
  ipcMain.handle('clip:get', () => payload());
  ipcMain.on('clip:copy', (_e, id) => {
    const it = find(id);
    if (!it) return;
    try { clipboard.writeText(it.text); } catch (e) { log('буфер обміну:', e.message); }
    // підніметься нагору, коли міст помітить зміну буфера
  });
  ipcMain.on('clip:pin', (_e, id) => {
    const it = find(id);
    if (!it) return;
    it.pinned = !it.pinned;
    trim(); save(); broadcast();
  });
  ipcMain.on('clip:delete', (_e, id) => {
    items = items.filter(x => x.id !== String(id));
    save(); broadcast();
  });
  ipcMain.on('clip:clear', () => {
    items = items.filter(x => x.pinned);       // закріплені лишаються
    save(); broadcast();
  });

  return { load, onText, payload, broadcast, clean, after };
}

module.exports = { create };
