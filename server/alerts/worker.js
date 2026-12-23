// Посередник між Atoll і alerts.in.ua.
// Ключ API живе лише тут (секрет ALERTS_TOKEN): правила сервісу забороняють вшивати його в програму.
// Один Durable Object на всіх опитує API й розсилає зміни підключеним острівцям (Server-Sent Events),
// тож кількість запитів до alerts.in.ua не залежить від кількості користувачів.
import { DurableObject } from 'cloudflare:workers';

const API = 'https://api.alerts.in.ua/v1/alerts/active.json';
const POLL_MS = 15000;       // 4 запити на хвилину; м'який ліміт сервісу — 8–10
const BACKOFF_MS = 60000;    // після 429 / 401 / 403
const FRESH_MS = 60000;      // старіший знімок новому клієнту не віддаємо — чекаємо на опитування
const MAX_CLIENTS = 5000;

const enc = new TextEncoder();
const msg = (event, data) => enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

// UID областей. Для районів і громад API повертає в location_oblast_uid їхній власний номер,
// а не номер області, тому область визначаємо за назвою.
const OBLAST = {
  'Автономна Республіка Крим': 29, 'Вінницька область': 4, 'Волинська область': 8, 'Дніпропетровська область': 9,
  'Донецька область': 28, 'Житомирська область': 10, 'Закарпатська область': 11, 'Запорізька область': 12,
  'Івано-Франківська область': 13, 'м. Київ': 31, 'Київська область': 14, 'Кіровоградська область': 15,
  'Луганська область': 16, 'Львівська область': 27, 'Миколаївська область': 17, 'Одеська область': 18,
  'Полтавська область': 19, 'Рівненська область': 5, 'м. Севастополь': 30, 'Сумська область': 20,
  'Тернопільська область': 21, 'Харківська область': 22, 'Херсонська область': 23, 'Хмельницька область': 3,
  'Черкаська область': 24, 'Чернівецька область': 26, 'Чернігівська область': 25
};

// лише те, що потрібно острівцю
const slim = list => list.filter(a => a && a.alert_type === 'air_raid').map(a => ({
  alert_type: a.alert_type,
  location_uid: String(a.location_uid),
  location_oblast_uid: String(OBLAST[a.location_oblast] || a.location_oblast_uid),
  location_type: a.location_type,
  alert_level: a.alert_level,
  location_title: a.location_title,
  location_raion: a.location_raion,
  started_at: a.started_at
}));

export class AlertHub extends DurableObject {
  clients = new Set();
  alerts = null;
  json = '';
  okAt = 0;
  nextAt = 0;
  lastModified = '';
  failures = 0;
  error = '';

  async fetch() {
    if (this.clients.size >= MAX_CLIENTS) return new Response('busy', { status: 503 });
    let ctl;
    const body = new ReadableStream({
      start: c => {
        ctl = c;
        this.clients.add(c);
        c.enqueue(enc.encode(': hi\n\n'));
        if (this.alerts && Date.now() - this.okAt < FRESH_MS) c.enqueue(msg('state', { alerts: this.alerts }));
        if (this.failures >= 2) c.enqueue(msg('down', { error: this.error }));
      },
      cancel: () => { this.clients.delete(ctl); }
    }, { highWaterMark: 64 });
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Math.max(Date.now(), this.nextAt));
    return new Response(body, {
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  send(chunk) {
    for (const c of this.clients) {
      try {
        if (c.desiredSize <= 0) { this.clients.delete(c); c.error(new Error('slow client')); continue; }
        c.enqueue(chunk);
      } catch { this.clients.delete(c); }
    }
  }

  // будильник, а не setInterval: у кожного спрацювання свій ліміт підзапитів
  async alarm() {
    if (!this.clients.size) return;          // нікого немає — API не турбуємо
    this.nextAt = Date.now() + POLL_MS;      // щоб нове підключення не запустило зайве опитування
    const wait = await this.poll();
    this.nextAt = Date.now() + wait;
    if (this.clients.size) await this.ctx.storage.setAlarm(this.nextAt);
  }

  async poll() {
    let status = 0;
    try {
      const headers = { Authorization: 'Bearer ' + this.env.ALERTS_TOKEN, 'User-Agent': 'Atoll-alerts-proxy' };
      if (this.lastModified) headers['If-Modified-Since'] = this.lastModified;
      const res = await fetch(API, { headers, signal: AbortSignal.timeout(10000) });
      status = res.status;
      if (status !== 304) {
        if (!res.ok) { await res.body?.cancel(); throw new Error('HTTP ' + status); }
        const j = await res.json();
        // несподівана відповідь — це помилка, а не «тривог немає»
        if (!j || !Array.isArray(j.alerts)) throw new Error('bad response');
        this.lastModified = res.headers.get('last-modified') || '';
        this.alerts = slim(j.alerts);
      }
      const json = JSON.stringify(this.alerts);
      const changed = json !== this.json || this.failures >= 2 || Date.now() - this.okAt >= FRESH_MS;
      this.json = json;
      this.okAt = Date.now();
      this.failures = 0;
      this.send(changed ? msg('state', { alerts: this.alerts }) : msg('ok', {}));
      return POLL_MS;
    } catch (e) {
      this.failures++;
      this.error = status === 429 ? 'limit' : status === 401 || status === 403 ? 'denied' : 'upstream';
      console.error('poll failed', status, e.message);
      this.send(this.failures >= 2 ? msg('down', { error: this.error }) : enc.encode(': retry\n\n'));
      return [401, 403, 429].includes(status) ? BACKOFF_MS : POLL_MS;
    }
  }
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (req.method !== 'GET' || pathname !== '/v1/stream') return new Response('Not found', { status: 404 });
    const hub = env.HUB.get(env.HUB.idFromName('main'), { locationHint: 'eeur' });
    return hub.fetch(req);
  }
};
