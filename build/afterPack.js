'use strict';
// afterPack: вписує іконку й дані про версію в Atoll.exe.
// Робимо це самі через resedit (чистий JavaScript), бо стандартний rcedit від electron-builder
// на Linux/macOS потребує Wine, а на Windows без підпису коду дає той самий результат.
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const ResEdit = await import('resedit');   // ESM-пакет — динамічний імпорт працює в Node 18+
  const { NtExecutable, NtExecutableResource, Resource, Data } = ResEdit.default || ResEdit;

  const info = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${info.productFilename}.exe`);
  const icoPath = path.join(context.packager.projectDir, 'assets', 'icon.ico');

  const exe = NtExecutable.from(fs.readFileSync(exePath));
  const res = NtExecutableResource.from(exe);

  // іконка: замінюємо наявну групу іконок Electron (зберігаючи її ID і мову)
  const ico = Data.IconFile.from(fs.readFileSync(icoPath));
  const groups = Resource.IconGroupEntry.fromEntries(res.entries);
  const target = groups[0] || { id: 1, lang: 1033 };
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, target.id, target.lang, ico.icons.map(i => i.data));

  // дані про версію (видно у властивостях файлу та диспетчері завдань)
  const [major, minor, patch] = info.version.split('.').map(n => parseInt(n, 10) || 0);
  const vi = Resource.VersionInfo.fromEntries(res.entries)[0] || Resource.VersionInfo.createEmpty();
  const lang = (vi.getAllLanguagesForStringValues()[0]) || { lang: 1033, codepage: 1200 };
  vi.setStringValues(lang, {
    FileDescription: info.productName,
    ProductName: info.productName,
    CompanyName: info.companyName || info.productName,
    LegalCopyright: info.copyright || '',
    InternalName: info.productName,
    OriginalFilename: `${info.productFilename}.exe`,
    FileVersion: info.version,
    ProductVersion: info.version
  });
  vi.setFileVersion(major, minor, patch, 0, lang.lang);
  vi.setProductVersion(major, minor, patch, 0, lang.lang);
  vi.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • afterPack: іконку й версію вписано в ${path.basename(exePath)}`);
};
