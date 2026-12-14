'use strict';
// Готує опис релізу для GitHub: бере з CHANGELOG.md секцію поточної версії (з package.json)
// і записує її в build/release-notes.md. electron-builder публікує цей файл як текст релізу
// (package.json → build.releaseInfo.releaseNotesFile), а Atoll показує його у вікні «Що нового».
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const { version } = pkg;
const pub = [].concat((pkg.build && pkg.build.publish) || [])[0] || {};
const changelogUrl = pub.owner && pub.repo ? `https://github.com/${pub.owner}/${pub.repo}/blob/main/CHANGELOG.md` : 'CHANGELOG.md';
const changelogPath = path.join(root, 'CHANGELOG.md');
const outPath = path.join(__dirname, 'release-notes.md');

function section(md, ver) {
  const lines = md.replace(/\r/g, '').split('\n');
  const esc = ver.replace(/\./g, '\\.');
  const start = lines.findIndex(l => new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`).test(l));
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  return lines.slice(start + 1, end).join('\n').replace(/^\s*\n|\n\s*$/g, '');
}

let notes = null;
try { notes = section(fs.readFileSync(changelogPath, 'utf8'), version); } catch {}

if (!notes) {
  console.warn(`⚠ У CHANGELOG.md немає секції для версії ${version} — у релізі буде загальний опис.`);
  notes = `Atoll ${version}. Повний перелік змін — у [CHANGELOG.md](${changelogUrl}).`;
}
fs.writeFileSync(outPath, notes + '\n', 'utf8');
console.log(`✓ Опис релізу ${version} → ${path.relative(root, outPath)} (${notes.split('\n').length} рядк.)`);
