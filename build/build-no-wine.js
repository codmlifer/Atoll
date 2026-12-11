'use strict';
// Збірка Windows-інсталятора на Linux/macOS без Wine.
// electron-builder генерує деінсталятор NSIS, запускаючи інсталятор через Wine.
// Але в нього є й чистий JS-шлях (UninstallerReader), який витягає деінсталятор
// прямо з файлу інсталятора, — вмикаємо саме його. На Windows цей скрипт не потрібен:
// там працює звичайне `npm run dist`.
const macosVersion = require('app-builder-lib/out/util/macosVersion');
macosVersion.isMacOsCatalina = () => true;   // єдине місце використання — вибір способу побудови деінсталятора

const { build, Platform, Arch } = require('electron-builder');

build({
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  publish: process.argv.includes('--publish') ? 'always' : 'never'
}).then(files => {
  console.log('\nГотово:\n' + files.map(f => '  ' + f).join('\n'));
}).catch(e => {
  console.error(e);
  process.exit(1);
});
