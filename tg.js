'use strict';
// Прямий міст острівця з Telegram (MTProto через GramJS).
// Острівець — окремий клієнт на вашому акаунті: нові повідомлення приходять напряму з серверів Telegram.
// Сесія і API-ключі зберігаються зашифрованими (Electron safeStorage, прив'язка до облікового запису Windows).

const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');
require('./src/i18n-data.js');
const { t } = require('./src/i18n.js');

let TelegramClient, StringSession, Api, NewMessage, Raw, utils, bigInt;
function loadGram() {
  if (TelegramClient) return true;
  try {
    ({ TelegramClient, Api, utils } = require('telegram'));
    try { bigInt = require('big-integer'); } catch { bigInt = require('telegram/node_modules/big-integer'); }
    ({ StringSession } = require('telegram/sessions'));
    ({ NewMessage } = require('telegram/events'));
    ({ Raw } = require('telegram/events'));
    return true;
  } catch (e) {
    return false;
  }
}

const authFile = () => path.join(app.getPath('userData'), 'telegram.bin');

// ───────── Стан ─────────
let client = null;
let creds = null;              // { apiId, apiHash, session }
let state = { status: 'off', me: null, error: null, step: null, hint: null, viaApp: false };
let pending = null;            // очікування вводу від користувача під час входу
let cancelled = false;
let hooks = { onMessage() {}, onState() {}, onAvatar() {}, onRead() {}, onCall() {}, onMissedCall() {}, log() {}, getOptions: () => ({}) };
let meId = null;

function setState(patch) {
  state = { ...state, ...patch };
  hooks.onState(publicState());
}
function publicState() {
  return {
    status: state.status,            // off | connecting | auth | online | error | unavailable
    me: state.me,
    error: state.error,
    step: state.step,                // phone | code | password (під час входу)
    hint: state.hint,
    viaApp: state.viaApp,
    hasCreds: !!(creds && creds.apiId && creds.apiHash),
    apiId: creds && creds.apiId ? String(creds.apiId) : '',
    encryption: safeStorage.isEncryptionAvailable()
  };
}

// ───────── Зашифроване сховище ─────────
function loadCreds() {
  try {
    if (!fs.existsSync(authFile())) return null;
    const buf = fs.readFileSync(authFile());
    if (!safeStorage.isEncryptionAvailable()) return null;
    return JSON.parse(safeStorage.decryptString(buf));
  } catch (e) {
    hooks.log('tg: не вдалося прочитати збережену сесію:', e.message);
    return null;
  }
}
function saveCreds() {
  if (!creds) return;
  if (!safeStorage.isEncryptionAvailable()) {
    hooks.log('tg: шифрування недоступне — сесію не збережено на диск');
    return;
  }
  try {
    fs.writeFileSync(authFile(), safeStorage.encryptString(JSON.stringify(creds)));
  } catch (e) { hooks.log('tg: не вдалося зберегти сесію:', e.message); }
}
function deleteCreds() {
  try { fs.unlinkSync(authFile()); } catch {}
}

// ───────── Вхід ─────────
function ask(step, extra = {}) {
  if (pending) pending.reject(new Error('REPLACED'));
  const err = extra.error || state.error || null;   // помилка попередньої спроби (напр. невірний код)
  return new Promise((resolve, reject) => {
    pending = { step, resolve, reject };
    setState({ status: 'auth', step, error: err, hint: extra.hint || null, viaApp: !!extra.viaApp });
  });
}

function authInput(step, value) {
  if (!pending || pending.step !== step) return false;
  const p = pending;
  pending = null;
  setState({ status: 'connecting', step: null, error: null });
  p.resolve(String(value || '').trim());
  return true;
}

function cancelAuth() {
  cancelled = true;
  if (pending) { const p = pending; pending = null; p.reject(new Error('CANCELLED')); }
}

const AUTH_ERRORS = {
  PHONE_NUMBER_INVALID: 'Невірний номер телефону',
  PHONE_CODE_INVALID: 'Невірний код',
  PHONE_CODE_EXPIRED: 'Код застарів — запросіть новий',
  PASSWORD_HASH_INVALID: 'Невірний пароль',
  PHONE_NUMBER_BANNED: 'Номер заблоковано в Telegram',
  API_ID_INVALID: 'Невірні API ID / API hash',
  FLOOD: 'Забагато спроб — зачекайте і спробуйте пізніше',
  NO_ACCOUNT: 'Акаунта з цим номером не існує (острівець не створює нові акаунти)'
};
function errText(err) {
  const m = (err && (err.errorMessage || err.message)) || String(err);
  for (const k of Object.keys(AUTH_ERRORS)) if (m.includes(k)) return t(AUTH_ERRORS[k]);
  return m;
}

function makeClient(sessionStr) {
  const c = new TelegramClient(new StringSession(sessionStr || ''), Number(creds.apiId), creds.apiHash, {
    connectionRetries: 10,
    autoReconnect: true,
    deviceModel: 'Atoll',
    systemVersion: 'Windows',
    appVersion: app.getVersion() || '1.0'
  });
  c.setLogLevel('error');
  return c;
}

async function connect(newCreds) {
  if (!loadGram()) {
    setState({ status: 'unavailable', error: t('Не встановлено бібліотеку telegram — виконайте npm install') });
    return;
  }
  if (newCreds && newCreds.apiId && newCreds.apiHash) {
    const changed = !creds || String(creds.apiId) !== String(newCreds.apiId) || creds.apiHash !== newCreds.apiHash;
    creds = { apiId: String(newCreds.apiId).trim(), apiHash: String(newCreds.apiHash).trim(), session: changed ? '' : (creds && creds.session) || '' };
  }
  if (!creds || !creds.apiId || !creds.apiHash) {
    setState({ status: 'off', error: t('Вкажіть API ID і API hash') });
    return;
  }
  if (!/^\d+$/.test(creds.apiId) || !/^[0-9a-f]{32}$/i.test(creds.apiHash)) {
    setState({ status: 'error', error: t('API ID — це число, API hash — 32 символи (0-9, a-f)') });
    return;
  }

  await disconnect(false);
  cancelled = false;
  state.error = null;
  setState({ status: 'connecting', error: null, step: null });
  client = makeClient(creds.session);

  try {
    await client.connect();
    const authorized = await client.checkAuthorization();
    if (!authorized) {
      await client.start({
        phoneNumber: () => ask('phone'),
        phoneCode: viaApp => ask('code', { viaApp }),
        password: hint => ask('password', { hint }),
        firstAndLastNames: async () => { throw new Error('NO_ACCOUNT'); },
        onError: async err => {
          if (cancelled || /NO_ACCOUNT|API_ID_INVALID|PHONE_NUMBER_BANNED/.test(err.message || err.errorMessage || '')) {
            if (!cancelled) setState({ error: errText(err) });
            return true;            // зупинити вхід
          }
          hooks.log('tg auth:', err.errorMessage || err.message);
          state.error = errText(err); // покажемо на наступному кроці
          return false;               // запитати ще раз
        }
      });
    }
    creds.session = client.session.save();
    saveCreds();

    const me = await client.getMe();
    meId = String(me.id);
    setState({
      status: 'online', step: null, error: null,
      me: { name: [me.firstName, me.lastName].filter(Boolean).join(' '), username: me.username || '' }
    });
    hooks.log('tg: підключено як', state.me.name);
    attachHandlers();
  } catch (e) {
    const raw = e.errorMessage || e.message || '';
    const msg = cancelled ? null : (/AUTH_USER_CANCEL/.test(raw) ? state.error : errText(e));
    hooks.log('tg: помилка підключення:', e.errorMessage || e.message);
    if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/.test(e.errorMessage || e.message || '')) {
      creds.session = '';           // сесію завершили з іншого пристрою
      saveCreds();
    }
    await disconnect(false);
    setState({ status: cancelled ? 'off' : 'error', step: null, error: cancelled ? null : (msg || state.error) });
  }
}

async function disconnect(updateState = true) {
  const c = client;
  client = null;
  muteCache.clear();
  if (c) { try { await c.disconnect(); } catch {} try { await c.destroy(); } catch {} }
  if (updateState) setState({ status: 'off', step: null });
}

async function logout() {
  cancelAuth();
  if (client) {
    try { await client.invoke(new Api.auth.LogOut()); } catch {}
  }
  await disconnect(false);
  creds = creds ? { apiId: creds.apiId, apiHash: creds.apiHash, session: '' } : null;
  deleteCreds();
  if (creds) saveCreds();        // ключі API залишаємо, сесію — ні
  setState({ status: 'off', me: null, error: null, step: null });
}

async function forget() {
  await logout();
  creds = null;
  deleteCreds();
  setState({ status: 'off', me: null, error: null });
}

// ───────── Сповіщення про нові повідомлення ─────────
const muteCache = new Map();   // peerId -> { muted, at }
const defaultMute = new Map(); // 'users'|'chats'|'broadcasts' -> { until, at }
const MUTE_TTL = 10 * 60 * 1000;

async function defaultMuteUntil(kind) {
  const c = defaultMute.get(kind);
  if (c && Date.now() - c.at < MUTE_TTL) return c.until;
  const peer = kind === 'users' ? new Api.InputNotifyUsers()
    : kind === 'chats' ? new Api.InputNotifyChats()
    : new Api.InputNotifyBroadcasts();
  let until = 0;
  try {
    const r = await client.invoke(new Api.account.GetNotifySettings({ peer }));
    until = r.muteUntil || 0;
  } catch {}
  defaultMute.set(kind, { until, at: Date.now() });
  return until;
}

async function isMuted(message, kind) {
  const key = String(message.chatId);
  const c = muteCache.get(key);
  if (c && Date.now() - c.at < MUTE_TTL) return c.muted;
  let until;
  try {
    const inputPeer = await message.getInputChat();
    const r = await client.invoke(new Api.account.GetNotifySettings({ peer: new Api.InputNotifyPeer({ peer: inputPeer }) }));
    until = r.muteUntil;
  } catch {}
  if (until === undefined || until === null) until = await defaultMuteUntil(kind);
  const muted = !!until && until > Date.now() / 1000;
  muteCache.set(key, { muted, at: Date.now() });
  return muted;
}

function displayName(e) {
  if (!e) return '';
  if (e.title) return e.title;
  return [e.firstName, e.lastName].filter(Boolean).join(' ') || (e.username ? '@' + e.username : '');
}

function mediaLabel(m) {
  if (m.sticker) return t('Стікер');
  if (m.gif) return 'GIF';
  if (m.voice) return t('🎤 Голосове повідомлення');
  if (m.video) return t('🎬 Відео');
  if (m.audio) return t('🎵 Аудіо');
  if (m.photo) return t('📷 Фото');
  if (m.poll) return t('📊 Опитування');
  if (m.geo) return t('📍 Локація');
  if (m.contact) return t('👤 Контакт');
  if (m.document) return t('📎 Файл');
  return '';
}

function linkFor(chat, message, kind) {
  const id = String(message.chatId || '').replace(/^-100/, '').replace(/^-/, '');
  if (chat && chat.username) {
    return kind === 'users' ? `tg://resolve?domain=${chat.username}`
      : `tg://resolve?domain=${chat.username}&post=${message.id}`;
  }
  if (kind === 'users') return `tg://user?id=${id}`;
  if (chat && (chat.megagroup || chat.broadcast)) return `tg://privatepost?channel=${id}&post=${message.id}`;
  return 'tg://';
}

const avatarDone = new Set();
// Об'єкт чату з події часто «неповний» (без access_hash) — тоді GramJS не може запросити фото.
// Тому за потреби беремо повний профіль через getEntity.
async function fetchAvatar(peerKey, m, chat) {
  return fetchAvatarFor(peerKey, chat, () => m.getInputChat());
}
async function fetchAvatarFor(peerKey, chat, getInput) {
  if (avatarDone.has(peerKey) || !client) return;
  avatarDone.add(peerKey);
  try {
    let buf = null;
    if (chat) {
      try { buf = await client.downloadProfilePhoto(chat, { isBig: false }); }
      catch (e) { hooks.log('tg avatar: швидкий спосіб не вдався —', e.message); }
    }
    if (!buf || !buf.length) {
      const full = await client.getEntity(await getInput());
      buf = await client.downloadProfilePhoto(full, { isBig: false });
    }
    if (buf && buf.length) {
      hooks.onAvatar(peerKey, `data:image/jpeg;base64,${Buffer.from(buf).toString('base64')}`);
    } else {
      hooks.log('tg avatar: у чату немає фото або воно приховане', peerKey);
    }
  } catch (e) {
    hooks.log('tg avatar: помилка', peerKey, e.errorMessage || e.message);
    avatarDone.delete(peerKey);   // спробуємо ще раз із наступним повідомленням
  }
}

// ───────── Чати: адреси для відповіді / «прочитано» ─────────
const peers = new Map();   // chatId -> InputPeer (поточний сеанс)
function serializePeer(p) {
  if (!p) return null;
  if (p.className === 'InputPeerUser') return { t: 'u', id: String(p.userId), h: String(p.accessHash) };
  if (p.className === 'InputPeerChannel') return { t: 'c', id: String(p.channelId), h: String(p.accessHash) };
  if (p.className === 'InputPeerChat') return { t: 'g', id: String(p.chatId) };
  return null;
}
function deserializePeer(d) {
  if (!d || !bigInt) return null;
  try {
    if (d.t === 'u') return new Api.InputPeerUser({ userId: bigInt(d.id), accessHash: bigInt(d.h) });
    if (d.t === 'c') return new Api.InputPeerChannel({ channelId: bigInt(d.id), accessHash: bigInt(d.h) });
    if (d.t === 'g') return new Api.InputPeerChat({ chatId: bigInt(d.id) });
  } catch {}
  return null;
}
async function resolvePeer(chatId, desc) {
  if (peers.has(chatId)) return peers.get(chatId);
  const p = deserializePeer(desc);
  if (p) { peers.set(chatId, p); return p; }
  try { return await client.getInputEntity(chatId); } catch { return null; }
}

async function reply({ chatId, peer, msgId, isGroup, text }) {
  if (!client || state.status !== 'online') return { ok: false, error: t('Telegram не підключено') };
  text = String(text || '').trim();
  if (!text) return { ok: false, error: t('Порожнє повідомлення') };
  const p = await resolvePeer(chatId, peer);
  if (!p) return { ok: false, error: t('Не вдалося знайти чат') };
  try {
    // у групах — відповідь із цитатою, в особистих — звичайне повідомлення
    await client.sendMessage(p, { message: text, replyTo: isGroup ? msgId : undefined });
    try { await client.markAsRead(p, undefined, { maxId: msgId }); } catch {}
    return { ok: true };
  } catch (e) {
    hooks.log('tg reply:', e.errorMessage || e.message);
    return { ok: false, error: errText(e) };
  }
}

async function markRead({ chatId, peer, msgId }) {
  if (!client || state.status !== 'online') return { ok: false, error: t('Telegram не підключено') };
  const p = await resolvePeer(chatId, peer);
  if (!p) return { ok: false, error: t('Не вдалося знайти чат') };
  try {
    await client.markAsRead(p, undefined, { maxId: msgId });
    return { ok: true };
  } catch (e) {
    hooks.log('tg read:', e.errorMessage || e.message);
    return { ok: false, error: errText(e) };
  }
}

async function onNewMessage(event) {
  try {
    const m = event.message;
    if (!m || m.out) return;
    const opts = hooks.getOptions();
    const kind = m.isPrivate ? 'users' : (m.isGroup ? 'chats' : 'broadcasts');
    if (kind === 'broadcasts' && !opts.channels) return;
    if (kind === 'chats' && opts.groups === false) return;
    if (opts.respectMute !== false && await isMuted(m, kind)) return;

    const [chat, sender] = await Promise.all([m.getChat().catch(() => null), m.getSender().catch(() => null)]);
    const chatName = displayName(chat) || 'Telegram';
    const senderName = displayName(sender);
    const text = [mediaLabel(m), m.message || ''].filter(Boolean).join(m.message && mediaLabel(m) ? ' · ' : '');
    const body = kind === 'chats' && senderName ? `${senderName}: ${text}` : text;
    const peerKey = 'tg:' + String(m.chatId);
    let inputPeer = null;
    try { inputPeer = await m.getInputChat(); if (inputPeer) peers.set(String(m.chatId), inputPeer); } catch {}

    hooks.onMessage({
      key: `tgapi|${m.chatId}|${m.id}`,
      title: chatName,
      body: body || t('Нове повідомлення'),
      time: (m.date ? m.date * 1000 : Date.now()),
      iconKey: peerKey,
      link: linkFor(chat, m, kind),
      chatId: String(m.chatId),
      msgId: m.id,
      peer: serializePeer(inputPeer),
      isGroup: kind === 'chats'
    });
    // аватарка — після показу, щоб не затримувати сповіщення
    fetchAvatar(peerKey, m, chat);
  } catch (e) {
    hooks.log('tg: помилка обробки повідомлення:', e.message);
  }
}

// ───────── Дзвінки ─────────
// Острівець не може вести розмову (медіапротокол дзвінків Telegram недоступний для Node.js),
// але показує вхідний дзвінок, вміє його відхилити, відповісти текстом і відкрити Telegram.
const calls = new Map();   // id -> { id, accessHash, userId, direction, status, video, startedAt, name, iconKey, declined }

function callPublic(c) {
  if (!c) return null;
  return {
    id: c.id, status: c.status, direction: c.direction, video: !!c.video,
    startedAt: c.startedAt || 0, name: c.name, iconKey: c.iconKey, chatId: c.userId
  };
}

async function onPhoneCall(u) {
  const pc = u.phoneCall;
  if (!pc) return;
  const id = String(pc.id);
  hooks.log('tg call:', pc.className, id);
  let c = calls.get(id);

  if (pc instanceof Api.PhoneCallDiscarded) {
    if (!c) return;
    const wasActive = c.status === 'active';
    const reason = pc.reason ? pc.reason.className : '';
    hooks.log('tg call: завершено, причина', reason || '(немає — ймовірно, прийнято на іншому пристрої)');
    c.status = 'ended';
    hooks.onCall(callPublic(c));
    // пропущений: вхідний, не прийнятий, не відхилений нами, і Telegram сам каже «Missed»
    // (якщо прийняли на телефоні, інші сеанси отримують завершення без причини Missed)
    if (c.direction === 'in' && !wasActive && !c.declined && reason === 'PhoneCallDiscardReasonMissed') {
      hooks.onMissedCall({ ...callPublic(c), peer: c.peer, reason });
    }
    calls.delete(id);
    return;
  }
  if (pc instanceof Api.PhoneCallEmpty) return;

  if (!c) {
    const incoming = meId && String(pc.adminId) !== meId;
    const userId = String(incoming ? pc.adminId : pc.participantId);
    c = {
      id, accessHash: pc.accessHash, userId,
      direction: incoming ? 'in' : 'out',
      video: !!pc.video, status: 'ringing',
      name: 'Telegram', iconKey: 'tg:' + userId, peer: null
    };
    calls.set(id, c);
    // ім'я та аватарка того, хто дзвонить
    try {
      const user = await client.getEntity(pc[incoming ? 'adminId' : 'participantId']);
      c.name = displayName(user) || c.name;
      try { const ip = utils.getInputPeer(user); peers.set(userId, ip); c.peer = serializePeer(ip); } catch {}
      fetchAvatarFor(c.iconKey, user, () => client.getInputEntity(user));
    } catch (e) { hooks.log('tg call: не вдалося отримати співрозмовника', e.message); }
  }
  c.accessHash = pc.accessHash || c.accessHash;

  if (pc instanceof Api.PhoneCallRequested || pc instanceof Api.PhoneCallWaiting) {
    c.status = c.direction === 'in' ? 'ringing' : 'outgoing';
  } else if (pc instanceof Api.PhoneCallAccepted || pc instanceof Api.PhoneCall) {
    if (c.status !== 'active') {
      c.status = 'active';
      c.startedAt = pc.startDate ? pc.startDate * 1000 : Date.now();
      if (c.direction === 'in') c.answeredElsewhere = true;
    }
  }
  hooks.onCall(callPublic(c));
}

async function declineCall(id) {
  const c = calls.get(String(id));
  if (!c || !client) return { ok: false, error: t('Дзвінок уже завершено') };
  c.declined = true;
  try {
    await client.invoke(new Api.phone.DiscardCall({
      peer: new Api.InputPhoneCall({ id: bigInt(c.id), accessHash: c.accessHash }),
      duration: 0,
      reason: c.status === 'active' ? new Api.PhoneCallDiscardReasonHangup() : new Api.PhoneCallDiscardReasonBusy(),
      connectionId: bigInt(0),
      video: !!c.video
    }));
    return { ok: true };
  } catch (e) {
    hooks.log('tg call decline:', e.errorMessage || e.message);
    return { ok: false, error: errText(e) };
  }
}

async function declineWithMessage(id, text) {
  const c = calls.get(String(id));
  const target = c ? { chatId: c.userId, peer: c.peer } : null;
  const r = await declineCall(id);
  if (target && text) {
    const p = await resolvePeer(target.chatId, target.peer);
    if (p) { try { await client.sendMessage(p, { message: text }); } catch (e) { return { ok: false, error: errText(e) }; } }
  }
  return r;
}

function attachHandlers() {
  if (!client) return;
  client.addEventHandler(u => { onPhoneCall(u).catch(e => hooks.log('tg call:', e.message)); },
    new Raw({ types: [Api.UpdatePhoneCall] }));
  client.addEventHandler(onNewMessage, new NewMessage({ incoming: true }));
  // змінили налаштування сповіщень у Telegram — скидаємо кеш
  client.addEventHandler(() => { muteCache.clear(); defaultMute.clear(); },
    new Raw({ types: [Api.UpdateNotifySettings] }));
  // прочитали чат на іншому пристрої — позначаємо і в острівці
  client.addEventHandler(u => {
    try {
      const chatId = u instanceof Api.UpdateReadChannelInbox
        ? utils.getPeerId(new Api.PeerChannel({ channelId: u.channelId }))
        : utils.getPeerId(u.peer);
      hooks.onRead(String(chatId), u.maxId);
    } catch {}
  }, new Raw({ types: [Api.UpdateReadHistoryInbox, Api.UpdateReadChannelInbox] }));
}

// ───────── Публічне API ─────────
function init(h) {
  hooks = { ...hooks, ...h };
  creds = loadCreds();
  if (creds && creds.session) connect();      // автопідключення збереженої сесії
  else setState({ status: 'off' });
}

async function ensureConnected() {
  if (!client || state.status !== 'online') return;
  try {
    if (!client.connected) {
      hooks.log('tg: перепідключення після пробудження');
      await client.connect();
    }
  } catch (e) { hooks.log('tg: не вдалося перепідключитись:', e.message); }
}

module.exports = {
  init, connect, authInput, cancelAuth, logout, forget, ensureConnected, reply, markRead,
  declineCall, declineWithMessage,
  getState: publicState,
  isOnline: () => state.status === 'online'
};
