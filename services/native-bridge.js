'use strict';
// Зв'язок із Windows. Основний варіант — одна програма native/AtollBridge.exe на всі черги (main, notif, sys).
// Якщо її немає або вона не запускається (наприклад, заблокував антивірус) — запасний: окремий процес
// PowerShell (native/bridge.ps1) на кожну чергу. Протокол описано на початку AtollBridge.cs і bridge.ps1.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';

// Розбирає потік на рядки
function onLines(stream, cb) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/^\uFEFF/, '').trim();
      buf = buf.slice(i + 1);
      if (line) cb(line);
    }
  });
}
const parse = s => { try { return JSON.parse(s); } catch { return null; } };

// ───── Спільний процес AtollBridge.exe ─────
const host = {
  exe: nativeScriptPath('AtollBridge.exe'),
  proc: null,
  failed: false,      // true — до кінця сеансу працюємо через PowerShell
  crashes: [],        // коли програма несподівано завершувалась
  pending: new Map(), // id → { lane, resolve, timer }
  nextId: 1,
  lastReply: 0,
  lanes: new Set(),   // черги, що користуються програмою

  start(log) {
    if (this.proc || this.failed) return;
    if (!fs.existsSync(this.exe)) return this.fallback('файлу немає', log);
    let proc;
    try { proc = spawn(this.exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { return this.fallback(e.message, log); }
    this.proc = proc;
    this.lastReply = Date.now();
    onLines(proc.stdout, line => {
      this.lastReply = Date.now();
      const i = line.indexOf(' ');
      this.settle(Number(line.slice(0, i)), parse(line.slice(i + 1)));
    });
    proc.stderr.on('data', d => log('native: ' + d.toString().trim().slice(0, 500)));
    proc.stdin.on('error', e => { if (!proc.expected) log('native: stdin', e.code || e.message); });
    let ended = false;
    const gone = why => {
      if (ended) return;
      ended = true;
      if (this.proc === proc) this.proc = null;
      [...this.pending].filter(([, p]) => p.proc === proc).forEach(([id]) => this.settle(id, null));
      if (proc.expected) return;
      log('native: AtollBridge завершився,', why);
      const now = Date.now();
      this.crashes = this.crashes.filter(t => now - t < 60000).concat(now);
      if (this.crashes.length >= 3) return this.fallback('тричі завершився за хвилину', log);
      setTimeout(() => { if (this.lanes.size) this.start(log); }, 1000);
    };
    proc.on('error', e => { if (!proc.pid) { ended = true; this.proc = null; this.fallback(e.message, log); } });
    proc.on('exit', code => gone('код ' + code));
    log('native: AtollBridge запущено');
  },
  fallback(why, log) {
    if (this.failed) return;
    this.failed = true;
    log('native: AtollBridge не працює —', why, '— переходжу на PowerShell');
    this.kill();
    for (const lane of this.lanes) lane.startPs();
  },
  settle(id, value) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.resolve(value);
  },
  request(lane, cmd, timeout) {
    return new Promise(resolve => {
      const proc = this.proc;
      if (!proc || proc.stdin.destroyed || proc.stdin.writableEnded) return resolve(null);
      const id = this.nextId++;
      const timer = setTimeout(() => {
        // мовчить лише ця черга — починаємо її заново; мовчить уся програма — перезапускаємо її
        if (this.proc === proc && Date.now() - this.lastReply > timeout) this.restart(lane.log);
        else this.reset(lane);
      }, timeout);
      this.pending.set(id, { lane, proc, resolve, timer });
      try { proc.stdin.write(`${id} ${lane.mode} ${cmd}\n`); } catch { this.settle(id, null); }
    });
  },
  reset(lane) {
    [...this.pending].filter(([, p]) => p.lane === lane).forEach(([id]) => this.settle(id, null));
    if (this.proc) { try { this.proc.stdin.write(`0 ${lane.mode} reset\n`); } catch {} }
  },
  restart(log) {
    this.kill();
    if (this.lanes.size) this.start(log);
  },
  kill() {
    const proc = this.proc;
    this.proc = null;
    [...this.pending.keys()].forEach(id => this.settle(id, null));
    if (proc) { proc.expected = true; try { proc.stdin.end(); proc.kill(); } catch {} }
  }
};

class NativeBridge {
  constructor(script, mode = 'main', log = () => {}) {
    this.script = script;
    this.mode = mode;
    this.log = log;
    this.ps = null;       // процес PowerShell (лише в запасному режимі)
    this.queue = [];
    this.stopped = true;  // ще не запущено
  }
  get proc() { return host.failed ? this.ps : host.proc; }
  start() {
    if (!IS_WIN || !this.stopped) return;
    this.stopped = false;
    host.lanes.add(this);
    if (host.failed) this.startPs();
    else host.start(this.log);
  }
  request(cmd, timeout = 15000) {
    if (this.stopped) return Promise.resolve(null);
    return host.failed ? this.requestPs(cmd, timeout) : host.request(this, cmd, timeout);
  }
  // Почати цю чергу заново, не чіпаючи інших
  restart() {
    if (!IS_WIN || this.stopped) return;
    if (!host.failed) host.reset(this);
    else if (this.ps) { try { this.ps.kill(); } catch {} }   // обробник exit запустить заново
    else this.startPs();
  }
  stop() {
    this.stopped = true;
    host.lanes.delete(this);
    if (!host.failed) {
      host.reset(this);
      if (!host.lanes.size) host.kill();
      return;
    }
    const ps = this.ps;
    this.ps = null;
    this.flushPs();
    if (ps) { try { ps.stdin.end(); ps.kill(); } catch {} }
  }

  // ───── Запасний варіант: PowerShell ─────
  startPs() {
    if (!IS_WIN || this.stopped || this.ps) return;
    const ps = this.ps = spawn('powershell.exe',
      ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script, this.mode],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    onLines(ps.stdout, line => {
      if (this.ps !== ps) return;
      const p = this.queue.shift();
      if (!p) return;
      clearTimeout(p.timer);
      p.resolve(parse(line));
    });
    ps.stderr.on('data', d => console.error('[native]', d.toString().trim()));
    // Помилки запису в stdin (процес уже завершується) приходять подією, а не винятком —
    // без обробника Node показує «Uncaught Exception: write after end».
    ps.stdin.on('error', e => this.log(`native[${this.mode}]: stdin`, e.code || e.message));
    ps.on('error', e => console.error('[native] spawn error', e));
    this.log(`native[${this.mode}]: міст PowerShell запущено`);
    ps.on('exit', code => {
      this.log(`native[${this.mode}]: міст PowerShell завершився, код`, code);
      if (this.ps !== ps) return;   // зупинили самі
      this.ps = null;
      this.flushPs();
      setTimeout(() => this.startPs(), 3000);
    });
  }
  flushPs() { this.queue.splice(0).forEach(p => { clearTimeout(p.timer); p.resolve(null); }); }
  requestPs(cmd, timeout) {
    return new Promise(resolve => {
      const stdin = this.ps && this.ps.stdin;
      if (!stdin || stdin.destroyed || stdin.writableEnded) return resolve(null);
      const p = { resolve };
      // Якщо відповідь зависла — перезапускаємо процес, щоб не зсунулась черга
      p.timer = setTimeout(() => { if (this.ps) this.ps.kill(); }, timeout);
      this.queue.push(p);
      try { stdin.write(cmd + '\n'); } catch { clearTimeout(p.timer); resolve(null); }
    });
  }
}

function nativeScriptPath(name = 'bridge.ps1') {
  // У зібраному застосунку скрипти лежать у app.asar.unpacked
  return path.join(__dirname, '..', 'native', name).replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

module.exports = { NativeBridge, nativeScriptPath, restartNative: log => { if (!host.failed) host.restart(log); } };
