'use strict';
// Готує src/ua-map.js — контури областей, районів і громад для карти тривог —
// і services/ua-raions.json — назви районів за областями: { uid: [[українською, латинкою]] }.
//   node build/make-ua-map.js <папка з ukr_admin1/2/3.geojson>
// Дані: Картографія через OCHA, ліцензія CC BY-IGO,
// https://data.humdata.org/dataset/cod-ab-ukr (ukr_admin_boundaries.geojson.zip)
const fs = require('fs');
const path = require('path');

const UID = {   // UID областей alerts.in.ua (див. REGIONS у services/air-alert.js)
  'Автономна Республіка Крим': 29, 'Вінницька': 4, 'Волинська': 8, 'Дніпропетровська': 9, 'Донецька': 28, 'Житомирська': 10,
  'Закарпатська': 11, 'Запорізька': 12, 'Івано-Франківська': 13, 'Київ': 31, 'Київська': 14, 'Кіровоградська': 15, 'Луганська': 16,
  'Львівська': 27, 'Миколаївська': 17, 'Одеська': 18, 'Полтавська': 19, 'Рівненська': 5, 'Севастополь': 30, 'Сумська': 20,
  'Тернопільська': 21, 'Харківська': 22, 'Херсонська': 23, 'Хмельницька': 3, 'Черкаська': 24, 'Чернівецька': 26, 'Чернігівська': 25
};
const W = 1000, PAD = 6, FINE = 8;      // FINE — точність сітки, на якій шукаємо спільні межі
const fix = s => s.replace(/[’ʼ`]/g, "'").trim();
const load = n => JSON.parse(fs.readFileSync(path.join(process.argv[2], `ukr_admin${n}.geojson`), 'utf8')).features.map(f => {
  const p = f.properties, uid = UID[fix(p.adm1_name1)];
  if (!uid) throw new Error('Невідома область ' + p.adm1_name1);
  const g = f.geometry;
  return { uid: String(uid), en: p[`adm${n}_name`], name: fix(p[`adm${n}_name1`]), raion: n === 3 ? fix(p.adm2_name1) : '', rings: (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).flat() };
});
const merc = ([lon, lat]) => [lon * Math.PI / 180, -Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
const obl = load(1), rai = load(2);
rai.forEach(s => { if (s.name.startsWith('Чорнобильська зона')) { s.name = 'Вишгородський'; s.en = 'Vyshhorodskyi'; } });   // зона відчуження належить до цього району
const names = {};
rai.filter(s => s.uid !== '30' && s.uid !== '31' && !/^Чорнобильська/.test(s.name)).forEach(s => {
  const l = names[s.uid] = names[s.uid] || [];
  if (!l.some(x => x[0] === s.name)) l.push([s.name, s.en]);
});
Object.values(names).forEach(l => l.sort((a, b) => a[0].localeCompare(b[0], 'uk')));
fs.writeFileSync(path.join(__dirname, '..', 'services', 'ua-raions.json'), JSON.stringify(names).replace(/\]\],/g, ']],\n') + '\n');
const hro = load(3).filter(s => !['29', '30', '31'].includes(s.uid));          // там тривогу оголошують лише повністю
if (new Set(obl.map(s => s.uid)).size !== 27) throw new Error('Має бути 27 регіонів');

let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (const s of obl) for (const r of s.rings) for (const c of r) {
  const [x, y] = merc(c);
  x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
}
const k = (W - 2 * PAD) / (x1 - x0);
const H = Math.ceil((y1 - y0) * k + 2 * PAD);
const snap = c => { const [x, y] = merc(c); return [Math.round(((x - x0) * k + PAD) * FINE), Math.round(((y - y0) * k + PAD) * FINE)]; };
const key = p => p[0] * 100000 + p[1];

function dp(pts, tol) {                    // Дуглас — Пекер
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(), [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = Math.hypot(dx, dy);
    let m = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L ? Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / L : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
      if (d > m) { m = d; at = i; }
    }
    if (m > tol) { keep[at] = 1; st.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Спрощує набір контурів так, щоб спільні межі лишалися спільними: ділимо їх на дуги у вузлах
function simplify(shapes, tol) {
  const nb = new Map(), node = new Set();
  const rings = shapes.map(s => s.rings.map(r => {
    const q = r.map(snap).filter((p, i, a) => !i || key(p) !== key(a[i - 1]));
    if (q.length > 1 && key(q[0]) === key(q[q.length - 1])) q.pop();
    return q;
  }).filter(q => q.length > 2));
  for (const rs of rings) for (const q of rs) q.forEach((p, i) => {
    const a = key(q[(i + q.length - 1) % q.length]), b = key(q[(i + 1) % q.length]), pair = Math.min(a, b) + ':' + Math.max(a, b), me = key(p);
    if (!nb.has(me)) nb.set(me, pair); else if (nb.get(me) !== pair) node.add(me);
  });
  const arc = pts => {                     // однаковий напрямок — однаковий результат для обох сусідів
    const rev = key(pts[0]) > key(pts[pts.length - 1]);
    const r = dp(rev ? [...pts].reverse() : pts, tol * FINE);
    return rev ? r.reverse() : r;
  };
  const path = q => {
    let cuts = q.map((p, i) => (node.has(key(p)) ? i : -1)).filter(i => i >= 0);
    if (cuts.length < 2) {                 // острів чи анклав: ділимо у двох сталих точках
      const lo = q.reduce((m, p, i) => (key(p) < key(q[m]) ? i : m), 0), hi = q.reduce((m, p, i) => (key(p) > key(q[m]) ? i : m), 0);
      cuts = [...new Set([...cuts, lo, hi])].sort((a, b) => a - b);
    }
    const out = [];
    cuts.forEach((c, i) => {
      const e = cuts[(i + 1) % cuts.length], pts = [];
      for (let j = c; ; j = (j + 1) % q.length) { pts.push(q[j]); if (j === e && pts.length > 1) break; }
      out.push(...arc(pts).slice(0, -1));
    });
    const g = out.map(p => [Math.round(p[0] / FINE), Math.round(p[1] / FINE)]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
    if (g.length < 3) return '';
    return `M${g[0]}l` + g.slice(1).map((p, i) => `${p[0] - g[i][0]},${p[1] - g[i][1]}`).join(' ').replace(/ -/g, '-').replace(/,-/g, '-') + 'z';
  };
  return rings.map(rs => rs.map(path).join(''));
}

const d12 = simplify([...obl, ...rai], 0.7), d3 = simplify(hro, 0.8);
const top = s => (s.uid === '31' || s.uid === '30' ? 1 : 0);      // Київ і Севастополь — поверх областей навколо
const regions = obl.map((s, i) => [s.uid, d12[i], top(s)]).sort((a, b) => a[2] - b[2]).map(x => x.slice(0, 2));
// ключ — «UID області|назва», а для однойменних громад однієї області ще й «|район»
const count = {};
hro.forEach(s => { const n = `${s.uid}|${s.name}`; count[n] = (count[n] || 0) + 1; });
const group = (list, d) => {
  const o = {};
  list.forEach((s, i) => { let n = `${s.uid}|${s.name}`; if (s.raion && count[n] > 1) n += '|' + s.raion; o[n] = (o[n] || '') + d[i]; });
  return o;
};
const raions = group(rai, d12.slice(obl.length)), hromadas = group(hro, d3);
fs.writeFileSync(path.join(__dirname, '..', 'src', 'ua-map.js'),
  `// Згенеровано build/make-ua-map.js. Межі: Картографія через OCHA, CC BY-IGO, спрощено.\nwindow.ATOLL_UA_MAP = ${JSON.stringify({ w: W, h: H, regions, raions, hromadas }).replace(/z",("|\[)/g, 'z",\n$1')};\n`);
console.log(`${regions.length} областей, ${Object.keys(raions).length} районів, ${Object.keys(hromadas).length} громад, ${W}×${H}`);
