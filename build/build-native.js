'use strict';
// Збирає native/AtollBridge.exe компілятором C#, що входить до Windows (.NET Framework 4) — нічого не завантажує.
// Викликається з npm start і з electron-builder перед пакуванням (beforePack); працює, лише коли код новіший за exe.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DIR = path.join(__dirname, '..', 'native');
const OUT = path.join(DIR, 'AtollBridge.exe');
const SRC = ['AtollBridge.cs', 'WinAudio.cs', 'WinSys.cs'].map(f => path.join(DIR, f));
const WINRT = ['Foundation', 'Media', 'UI', 'Storage', 'ApplicationModel', 'Data', 'System', 'Devices'];

function build() {
  if (process.platform !== 'win32') {
    console.warn('  • AtollBridge.exe збирається лише у Windows — у цій збірці працюватиме міст PowerShell');
    return;
  }
  const newest = Math.max(...[...SRC, __filename].map(f => fs.statSync(f).mtimeMs));
  if (fs.existsSync(OUT) && fs.statSync(OUT).mtimeMs > newest) return;

  const win = process.env.SystemRoot || 'C:\\Windows';
  const net = path.join(win, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const refs = [
    ...['System.Runtime.WindowsRuntime', 'System.Runtime', 'System.Runtime.InteropServices.WindowsRuntime', 'System.Threading.Tasks']
      .map(n => path.join(net, n + '.dll')),
    'System.Management.dll',
    ...WINRT.map(n => path.join(win, 'System32', 'WinMetadata', `Windows.${n}.winmd`))
  ];
  const r = spawnSync(path.join(net, 'csc.exe'), [
    '/nologo', '/utf8output', '/codepage:65001', '/target:winexe', '/platform:x64', '/optimize+', '/nowarn:1701,1702',
    `/win32icon:${path.join(__dirname, '..', 'assets', 'icon.ico')}`,
    `/out:${OUT}`, ...refs.map(f => `/r:${f}`), ...SRC
  ], { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error('AtollBridge.exe не зібрано: ' + (r.error ? r.error.message : r.stdout + r.stderr));
  console.log(`  • зібрано AtollBridge.exe (${Math.round(fs.statSync(OUT).size / 1024)} КБ)`);
}

exports.default = async () => build();
if (require.main === module) {
  // без мосту застосунок теж працює (через PowerShell), тому запуск не зупиняємо
  try { build(); } catch (e) { console.warn(e.message); }
}
