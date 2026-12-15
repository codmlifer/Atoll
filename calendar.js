'use strict';
// Календар Atoll: підписки iCal (Google, Outlook, iCloud…) + власні нагадування.
// Розбір .ics, розгортання повторів (RRULE) з урахуванням часових поясів і літнього часу.

// ───────── Часові пояси ─────────
// Outlook підписує пояси назвами Windows — переводимо в IANA
const WIN_TZ = {
  'FLE Standard Time': 'Europe/Kyiv', 'E. Europe Standard Time': 'Europe/Chisinau',
  'GTB Standard Time': 'Europe/Bucharest', 'Russian Standard Time': 'Europe/Moscow',
  'Belarus Standard Time': 'Europe/Minsk', 'Turkey Standard Time': 'Europe/Istanbul',
  'W. Europe Standard Time': 'Europe/Berlin', 'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw', 'Romance Standard Time': 'Europe/Paris',
  'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'UTC': 'UTC', 'Coordinated Universal Time': 'UTC',
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver', 'Pacific Standard Time': 'America/Los_Angeles',
  'Israel Standard Time': 'Asia/Jerusalem', 'Arabian Standard Time': 'Asia/Dubai',
  'India Standard Time': 'Asia/Kolkata', 'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo', 'AUS Eastern Standard Time': 'Australia/Sydney'
};
const ALIAS_TZ = { 'Europe/Kiev': 'Europe/Kyiv' };

const tzOk = new Map();
function normTz(tz) {
  if (!tz) return null;
  tz = String(tz).replace(/^"|"$/g, '').replace(/^\/[^/]*\/[^/]*\//, '');   // «/mozilla.org/20050126_1/Europe/Kyiv»
  tz = WIN_TZ[tz] || ALIAS_TZ[tz] || tz;
  if (!tzOk.has(tz)) {
    let ok = true;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { ok = false; }
    // старі версії ICU не знають Europe/Kyiv
    if (!ok && tz === 'Europe/Kyiv') { tzOk.set(tz, 'Europe/Kiev'); }
    else tzOk.set(tz, ok ? tz : null);
  }
  return tzOk.get(tz);
}

const fmtCache = new Map();
function partsIn(ms, tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o;
}
// «настінний» час у поясі tz → мілісекунди UTC
function wallToMs(w, tz) {
  const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  if (tz === 'UTC') return guess;
  if (!tz) return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s).getTime();   // «плаваючий» час — місцевий
  let ms = guess;
  for (let i = 0; i < 3; i++) {
    const p = partsIn(ms, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = asUtc - guess;
    if (!diff) break;
    ms -= diff;
  }
  return ms;
}

// ───────── Розбір .ics ─────────
function unfold(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function unescape(v) {
  return String(v || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
}
function parseLine(line) {
  // NAME;PARAM=a;PARAM2="b:c":VALUE
  let i = 0, inQ = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (c === ':' && !inQ) break;
  }
  const head = line.slice(0, i), value = line.slice(i + 1);
  const segs = head.split(';');
  const params = {};
  for (const s of segs.slice(1)) {
    const k = s.indexOf('=');
    if (k > 0) params[s.slice(0, k).toUpperCase()] = s.slice(k + 1).replace(/^"|"$/g, '');
  }
  return { name: segs[0].toUpperCase(), params, value };
}

// значення дати → { wall, tz, allDay }
function parseDate(value, params) {
  const v = String(value).trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const allDay = params.VALUE === 'DATE' || !m[4];
  const wall = { y: +m[1], mo: +m[2], d: +m[3], h: allDay ? 0 : +m[4], mi: allDay ? 0 : +m[5], s: allDay ? 0 : +(m[6] || 0) };
  const tz = allDay ? null : (m[7] ? 'UTC' : normTz(params.TZID));
  return { wall, tz, allDay };
}
const toMs = d => wallToMs(d.wall, d.tz);

function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || '').trim());
  if (!m) return null;
  const ms = ((+m[2] || 0) * 7 * 86400 + (+m[3] || 0) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

function parseRrule(v) {
  const r = {};
  for (const kv of String(v).split(';')) {
    const [k, val] = kv.split('=');
    if (k && val !== undefined) r[k.toUpperCase()] = val;
  }
  return r;
}

function parseICS(text) {
  const events = [];
  let cur = null, depth = 0;
  for (const raw of unfold(text)) {
    if (!raw) continue;
    const { name, params, value } = parseLine(raw);
    if (name === 'BEGIN') {
      if (value.toUpperCase() === 'VEVENT' && !cur) { cur = { exdates: [], rdates: [] }; depth = 0; }
      else if (cur) depth++;                         // VALARM всередині події
      continue;
    }
    if (name === 'END') {
      if (cur && value.toUpperCase() === 'VEVENT' && depth === 0) { events.push(cur); cur = null; }
      else if (cur) depth--;
      continue;
    }
    if (!cur || depth > 0) continue;
    switch (name) {
      case 'UID': cur.uid = value.trim(); break;
      case 'SUMMARY': cur.summary = unescape(value); break;
      case 'LOCATION': cur.location = unescape(value); break;
      case 'DESCRIPTION': cur.description = unescape(value); break;
      case 'URL': cur.url = value.trim(); break;
      case 'STATUS': cur.status = value.trim().toUpperCase(); break;
      case 'DTSTART': cur.start = parseDate(value, params); break;
      case 'DTEND': cur.end = parseDate(value, params); break;
      case 'DURATION': cur.duration = parseDuration(value); break;
      case 'RRULE': cur.rrule = parseRrule(value); break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseDate(value, params); break;
      case 'EXDATE':
        for (const v of value.split(',')) { const d = parseDate(v, params); if (d) cur.exdates.push(d); }
        break;
      case 'RDATE':
        for (const v of value.split(',')) { const d = parseDate(v, params); if (d) cur.rdates.push(d); }
        break;
      case 'X-MICROSOFT-SKYPETEAMSMEETINGURL': case 'X-GOOGLE-CONFERENCE': cur.conf = value.trim(); break;
    }
  }
  return events.filter(e => e.start);
}

// ───────── Повтори ─────────
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const dim = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();               // днів у місяці (mo 1..12)
const dow = (y, mo, d) => new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
function addDays(w, n) {
  const t = new Date(Date.UTC(w.y, w.mo - 1, w.d + n));
  return { ...w, y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
function nthWeekday(y, mo, wd, n) {          // n=2 → другий, n=-1 → останній
  const days = dim(y, mo);
  if (n > 0) {
    const first = (wd - dow(y, mo, 1) + 7) % 7 + 1;
    const d = first + (n - 1) * 7;
    return d <= days ? d : null;
  }
  const last = days - ((dow(y, mo, days) - wd + 7) % 7);
  const d = last + (n + 1) * 7;
  return d >= 1 ? d : null;
}

// Усі початки повторів події (настінний час) у межах [fromMs, toMs]
function occurrences(ev, fromMs, toMsLimit) {
  const st = ev.start;
  const startMs = toMs(st);
  if (!ev.rrule) return [startMs];
  const r = ev.rrule;
  const freq = (r.FREQ || '').toUpperCase();
  const interval = Math.max(1, parseInt(r.INTERVAL, 10) || 1);
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? toMs(parseDate(r.UNTIL, {}) || st) : Infinity;
  const byDay = r.BYDAY ? r.BYDAY.split(',').map(s => {
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(s.trim().toUpperCase());
    return m ? { n: m[1] ? parseInt(m[1], 10) : 0, wd: DAYS.indexOf(m[2]) } : null;
  }).filter(x => x && x.wd >= 0) : null;
  const byMonthDay = r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number).filter(Boolean) : null;
  const byMonth = r.BYMONTH ? r.BYMONTH.split(',').map(Number) : null;

  const out = [];
  let n = 0, guard = 0;
  const emit = w => {
    const ms = wallToMs(w, st.tz);
    if (ms < startMs) return true;
    if (ms > until || n >= count) return false;
    n++;
    if (ms >= fromMs && ms <= toMsLimit) out.push(ms);
    return ms <= toMsLimit;
  };
  const base = st.wall;
  const timeOf = w => ({ ...w, h: base.h, mi: base.mi, s: base.s });

  if (freq === 'DAILY') {
    for (let w = base; guard++ < 5000; w = addDays(w, interval)) {
      if (byMonth && !byMonth.includes(w.mo)) continue;
      if (byDay && !byDay.some(b => b.wd === dow(w.y, w.mo, w.d))) continue;
      if (!emit(w)) break;
    }
  } else if (freq === 'WEEKLY') {
    const wds = byDay ? byDay.map(b => b.wd) : [dow(base.y, base.mo, base.d)];
    const wkst = DAYS.indexOf((r.WKST || 'MO').toUpperCase());
    // початок тижня, у якому стоїть DTSTART
    let week = addDays(base, -((dow(base.y, base.mo, base.d) - wkst + 7) % 7));
    outer: for (; guard++ < 3000; week = addDays(week, 7 * interval)) {
      const days = wds.map(wd => (wd - wkst + 7) % 7).sort((a, b) => a - b);
      for (const off of days) if (!emit(timeOf(addDays(week, off)))) break outer;
    }
  } else if (freq === 'MONTHLY') {
    let y = base.y, mo = base.mo;
    outer: for (; guard++ < 1500; ) {
      let ds = [];
      if (byMonthDay) ds = byMonthDay.map(d => d < 0 ? dim(y, mo) + d + 1 : d);
      else if (byDay) for (const b of byDay) {
        if (b.n) { const d = nthWeekday(y, mo, b.wd, b.n); if (d) ds.push(d); }
        else for (let d = 1; d <= dim(y, mo); d++) if (dow(y, mo, d) === b.wd) ds.push(d);
      } else ds = [base.d];
      if (r.BYSETPOS && ds.length) {
        ds.sort((a, b) => a - b);
        const pos = parseInt(r.BYSETPOS, 10);
        ds = [pos > 0 ? ds[pos - 1] : ds[ds.length + pos]].filter(Boolean);
      }
      for (const d of [...new Set(ds)].sort((a, b) => a - b)) {
        if (d < 1 || d > dim(y, mo)) continue;   // 31-ше в коротких місяцях пропускаємо, як у RFC
        if (!emit(timeOf({ y, mo, d }))) break outer;
      }
      mo += interval;
      while (mo > 12) { mo -= 12; y++; }
    }
  } else if (freq === 'YEARLY') {
    for (let y = base.y; guard++ < 300; y += interval) {
      const months = byMonth || [base.mo];
      let stop = false;
      for (const mo of months) {
        let ds = [];
        if (byDay && byDay.some(b => b.n)) for (const b of byDay) { const d = nthWeekday(y, mo, b.wd, b.n || 1); if (d) ds.push(d); }
        else ds = byMonthDay || [base.d];
        for (const d of ds) {
          if (d < 1 || d > dim(y, mo)) continue;
          if (!emit(timeOf({ y, mo, d }))) { stop = true; break; }
        }
        if (stop) break;
      }
      if (stop) break;
    }
  } else out.push(startMs);

  for (const rd of ev.rdates || []) { const ms = toMs(rd); if (ms >= fromMs && ms <= toMsLimit) out.push(ms); }
  return out;
}

const MEET_RE = /https?:\/\/(?:[\w-]+\.)?(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|telemost\.yandex\.\w+)\/[^\s<>"')\]]+/i;
function findJoinLink(ev) {
  for (const s of [ev.conf, ev.location, ev.url, ev.description]) {
    const m = s && MEET_RE.exec(s);
    if (m) return m[0];
  }
  return null;
}

// Події одного календаря в межах [from, to] → список показів
function expand(events, fromMs, toMsLimit, calId) {
  const overrides = new Map();      // uid|час → змінений екземпляр
  for (const e of events) if (e.recurrenceId && e.uid) overrides.set(e.uid + '|' + toMs(e.recurrenceId), e);
  const res = [];
  for (const e of events) {
    if (e.recurrenceId || e.status === 'CANCELLED') continue;
    const dur = e.end ? toMs(e.end) - toMs(e.start)
      : e.duration != null ? e.duration : (e.start.allDay ? 86400000 : 0);
    const ex = new Set(e.exdates.map(toMs));
    // шукаємо трохи раніше — щоб не загубити довгі події, що вже почалися
    for (const ms of occurrences(e, fromMs - Math.max(dur, 0), toMsLimit)) {
      if (ex.has(ms)) continue;
      const ov = overrides.get(e.uid + '|' + ms);
      if (ov) continue;                       // змінений екземпляр додамо окремо
      if (ms + Math.max(dur, 0) < fromMs) continue;
      res.push(occ(e, ms, dur, calId));
    }
  }
  for (const ov of overrides.values()) {
    if (ov.status === 'CANCELLED') continue;
    const ms = toMs(ov.start);
    const dur = ov.end ? toMs(ov.end) - ms : ov.duration != null ? ov.duration : 0;
    if (ms + dur >= fromMs && ms <= toMsLimit) res.push(occ(ov, ms, dur, calId));
  }
  return res;
}
function occ(e, ms, dur, calId) {
  let start = ms, end = ms + Math.max(dur, 0);
  if (e.start.allDay) {            // цілий день — у місцевому часі незалежно від поясу календаря
    const w = new Date(ms); start = new Date(w.getFullYear(), w.getMonth(), w.getDate()).getTime();
    const days = Math.max(1, Math.round(dur / 86400000));
    end = new Date(w.getFullYear(), w.getMonth(), w.getDate() + days).getTime();
  }
  return {
    key: `${calId}|${e.uid || e.summary}|${start}`,
    cal: calId,
    title: e.summary || '',
    location: e.location || '',
    start, end,
    allDay: !!e.start.allDay,
    join: findJoinLink(e)
  };
}

module.exports = { parseICS, expand, wallToMs, normTz, findJoinLink };
