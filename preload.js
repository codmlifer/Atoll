'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = [
  'state:media', 'state:lang', 'state:weather', 'state:platform', 'state:theme',
  'island:hover', 'settings:changed', 'notif:new', 'notif:history', 'notif:icon', 'tg:state', 'call:state', 'state:tuning', 'update:state', 'fav:list', 'settings:goto', 'fav:icon', 'state:caps', 'state:prefs', 'update:notify',
  'cal:state', 'cal:alert', 'dl:state', 'dl:done', 'update:rollback',
  'state:widgets', 'lyrics', 'shot:new', 'osd', 'priv:state', 'bt:state', 'bt:event', 'fx:state',
  'alert:state', 'alert:event', 'alert:info', 'clip:state'
];

contextBridge.exposeInMainWorld('myland', {
  on(channel, cb) {
    if (!CHANNELS.includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => cb(data));
  },
  ready: () => ipcRenderer.send('island:ready'),
  setMouse: inside => ipcRenderer.send('island:mouse', !!inside),
  input: () => ipcRenderer.send('island:input'),
  setRect: r => ipcRenderer.send('island:rect', { w: r.w, h: r.h }),
  mediaCmd: cmd => ipcRenderer.send('media:cmd', cmd),
  setVolume: v => ipcRenderer.send('media:volume', v),
  openSettings: section => ipcRenderer.send('settings:open', section || ''),
  identify: () => ipcRenderer.send('display:identify'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: patch => ipcRenderer.invoke('settings:set', patch),
  searchCity: q => ipcRenderer.invoke('weather:search', q),

  // сповіщення
  getNotifs: () => ipcRenderer.invoke('notif:get'),
  notifOpen: key => ipcRenderer.send('notif:open', key),
  notifDelete: key => ipcRenderer.send('notif:delete', key),
  notifClear: () => ipcRenderer.send('notif:clear'),
  notifReadAll: () => ipcRenderer.send('notif:read-all'),
  notifMute: appKey => ipcRenderer.send('notif:mute', appKey),
  notifCheckAccess: () => ipcRenderer.invoke('notif:check-access'),
  notifClearApp: appKey => ipcRenderer.send('notif:clear-app', appKey),
  notifReadApp: appKey => ipcRenderer.send('notif:read-app', appKey),

  // календар і нагадування
  calGet: () => ipcRenderer.invoke('cal:get'),
  calAddReminder: (text, at) => ipcRenderer.invoke('cal:add-reminder', { text, at }),
  calRemoveReminder: id => ipcRenderer.send('cal:remove-reminder', id),
  calSnooze: (key, min) => ipcRenderer.send('cal:snooze', { key, min }),
  calOpen: url => ipcRenderer.send('cal:open', url),
  calRefresh: () => ipcRenderer.invoke('cal:refresh'),
  calTest: url => ipcRenderer.invoke('cal:test', url),

  // завантаження
  dlOpen: id => ipcRenderer.send('dl:open', id),
  dlShow: id => ipcRenderer.send('dl:show', id),
  dlDefaultFolder: () => ipcRenderer.invoke('dl:default-folder'),
  dlPickFolder: () => ipcRenderer.invoke('dl:pick-folder'),
  tgOpen: target => ipcRenderer.send('tg:open', target),

  // прямий міст із Telegram
  tgGetState: () => ipcRenderer.invoke('tg:get-state'),
  tgConnect: creds => ipcRenderer.send('tg:connect', creds || null),
  tgAuthInput: (step, value) => ipcRenderer.send('tg:auth-input', { step, value }),
  tgCancel: () => ipcRenderer.send('tg:cancel'),
  tgLogout: () => ipcRenderer.send('tg:logout'),
  tgForget: () => ipcRenderer.send('tg:forget'),
  tgOpenMyTelegram: () => ipcRenderer.send('tg:open-mytg'),
  tgReply: (key, text) => ipcRenderer.invoke('tg:reply', { key, text }),
  tgMarkRead: key => ipcRenderer.invoke('tg:mark-read', key),
  setFocus: on => ipcRenderer.send('island:focus', !!on),
  callDecline: id => ipcRenderer.invoke('call:decline', id),
  callMessage: (id, text) => ipcRenderer.invoke('call:message', { id, text }),
  callAnswer: () => ipcRenderer.send('call:answer'),

  // про програму / оновлення
  appInfo: () => ipcRenderer.invoke('app:info'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateInstall: () => ipcRenderer.send('update:install'),
  updateReleases: () => ipcRenderer.invoke('update:releases'),
  updateInstallVersion: v => ipcRenderer.invoke('update:install-version', v),
  updateUnpin: () => ipcRenderer.invoke('update:unpin'),
  eqSource: () => ipcRenderer.invoke('eq:source'),
  shotSave: id => ipcRenderer.invoke('shot:save', id),
  shotOpen: id => ipcRenderer.send('shot:open', id),
  shotEdit: id => ipcRenderer.send('shot:edit', id),
  shotShow: id => ipcRenderer.send('shot:show', id),
  shotPickFolder: () => ipcRenderer.invoke('shot:pick-folder'),
  shotDefaultFolder: () => ipcRenderer.invoke('shot:default-folder'),
  fxGet: () => ipcRenderer.invoke('fx:get'),

  // повітряна тривога
  alertInfo: () => ipcRenderer.invoke('alert:info'),
  alertSetToken: token => ipcRenderer.invoke('alert:set-token', token),
  alertClearToken: () => ipcRenderer.invoke('alert:clear-token'),

  // історія буфера обміну
  clipGet: () => ipcRenderer.invoke('clip:get'),
  clipCopy: id => ipcRenderer.send('clip:copy', id),
  clipPin: id => ipcRenderer.send('clip:pin', id),
  clipDelete: id => ipcRenderer.send('clip:delete', id),
  clipClear: () => ipcRenderer.send('clip:clear'),
  eqLog: m => ipcRenderer.send('eq:log', m),
  updateNotes: what => ipcRenderer.invoke('update:notes', what || 'update'),
  releasesUrl: () => ipcRenderer.invoke('update:releases-url'),
  openData: () => ipcRenderer.send('app:open-data'),
  openLog: () => ipcRenderer.send('app:open-log'),
  openUrl: url => ipcRenderer.send('app:open-url', url),
  resetSettings: () => ipcRenderer.invoke('app:reset'),

  // обрані програми
  favGet: () => ipcRenderer.invoke('fav:get'),
  favStartApps: () => ipcRenderer.invoke('fav:start-apps'),
  favIcons: lnks => ipcRenderer.invoke('fav:icons', lnks),
  favAddApp: a => ipcRenderer.invoke('fav:add-app', a),
  favAddPaths: paths => ipcRenderer.invoke('fav:add-paths', paths),
  favPick: kind => ipcRenderer.invoke('fav:pick', kind),
  favRemove: id => ipcRenderer.invoke('fav:remove', id),
  favMove: (id, dir) => ipcRenderer.invoke('fav:move', { id, dir }),
  favRename: (id, name) => ipcRenderer.invoke('fav:rename', { id, name }),
  favLaunch: id => ipcRenderer.invoke('fav:launch', id),
  // шлях перетягнутого файлу (File.path прибрали в нових Electron)
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  openWinSettings: page => ipcRenderer.send('open:winsettings', page)
});
