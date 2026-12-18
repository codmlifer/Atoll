'use strict';
// Довгоживучий процес PowerShell (native/bridge.ps1): запит — рядок у stdin, відповідь — рядок JSON у stdout.
const path = require('path');
const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';

class NativeBridge {
  constructor(script, mode = 'main', log = () => {}) {
    this.script = script;
    this.mode = mode;
    this.log = log;
    this.proc = null;
    this.queue = [];
    this.buf = '';
    this.stopped = false;
  }
  start() {
    if (!IS_WIN || this.stopped) return;
    this.proc = spawn('powershell.exe',
      ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script, this.mode],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', chunk => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).replace(/^﻿/, '').trim();
        this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        const p = this.queue.shift();
        if (!p) continue;
        clearTimeout(p.timer);
        try { p.resolve(JSON.parse(line)); } catch { p.resolve(null); }
      }
    });
    this.proc.stderr.on('data', d => console.error('[native]', d.toString().trim()));
    // Помилки запису в stdin (процес уже завершується) приходять подією, а не винятком —
    // без обробника Node показує «Uncaught Exception: write after end».
    this.proc.stdin.on('error', e => this.log(`native[${this.mode}]: stdin`, e.code || e.message));
    this.proc.on('error', e => console.error('[native] spawn error', e));
    this.log(`native[${this.mode}]: міст запущено`);
    this.proc.on('exit', code => {
      this.log(`native[${this.mode}]: міст завершився, код`, code);
      this.proc = null;
      this.queue.splice(0).forEach(p => { clearTimeout(p.timer); p.resolve(null); });
      if (!this.stopped) setTimeout(() => this.start(), 3000);
    });
  }
  request(cmd, timeout = 15000) {
    return new Promise(resolve => {
      const stdin = this.proc && this.proc.stdin;
      if (this.stopped || !stdin || stdin.destroyed || stdin.writableEnded) return resolve(null);
      const p = { resolve };
      // Якщо відповідь зависла — перезапускаємо процес, щоб не зсунулась черга
      p.timer = setTimeout(() => { if (this.proc) this.proc.kill(); }, timeout);
      this.queue.push(p);
      try { this.proc.stdin.write(cmd + '\n'); } catch { clearTimeout(p.timer); resolve(null); }
    });
  }
  restart() {
    if (!IS_WIN || this.stopped) return;
    if (this.proc) { try { this.proc.kill(); } catch {} }   // обробник exit запустить заново
    else this.start();
  }
  stop() {
    this.stopped = true;
    const proc = this.proc;
    this.proc = null;
    this.queue.splice(0).forEach(p => { clearTimeout(p.timer); p.resolve(null); });
    if (proc) { try { proc.stdin.end(); proc.kill(); } catch {} }
  }
}

function nativeScriptPath(name = 'bridge.ps1') {
  // У зібраному застосунку скрипти лежать у app.asar.unpacked
  return path.join(__dirname, '..', 'native', name).replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

module.exports = { NativeBridge, nativeScriptPath };
