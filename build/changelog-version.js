'use strict';
// Запускається автоматично під час `npm version …` (скрипт "version" у package.json):
// переносить усе з «## [Unreleased]» у нову секцію «## [x.y.z] — дата» і лишає порожній Unreleased.
// npm додасть змінений CHANGELOG.md у коміт версії.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const file = path.join(root, 'CHANGELOG.md');
const md = fs.readFileSync(file, 'utf8').replace(/\r/g, '');

// --check (скрипт "preversion"): лише перевірити, що в [Unreleased] є що випускати — ДО зміни версії
if (process.argv.includes('--check')) {
  const u = md.match(/^##\s+\[?Unreleased\]?[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
  if (!u || !u[1].trim()) {
    console.error('✗ У CHANGELOG.md порожній розділ «## [Unreleased]». Спершу опишіть зміни, потім запускайте npm version.');
    process.exit(1);
  }
  console.log('✓ CHANGELOG.md: є зміни для випуску.');
  process.exit(0);
}

if (new RegExp(`^##\\s+\\[?${version.replace(/\./g, '\\.')}\\]?`, 'm').test(md)) {
  console.log(`CHANGELOG.md вже містить версію ${version} — нічого не змінюю.`);
  process.exit(0);
}
const m = md.match(/^##\s+\[?Unreleased\]?[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m);
if (!m || !m[1].trim()) {
  console.error(`✗ У CHANGELOG.md порожній розділ «## [Unreleased]». Опишіть зміни версії ${version} і повторіть npm version.`);
  process.exit(1);
}
const date = new Date().toISOString().slice(0, 10);
const updated = md.replace(m[0], `## [Unreleased]\n\n## [${version}] — ${date}\n${m[1].replace(/\s+$/, '')}\n\n`);
fs.writeFileSync(file, updated, 'utf8');
console.log(`✓ CHANGELOG.md: зміни перенесено у секцію ${version} (${date}).`);
