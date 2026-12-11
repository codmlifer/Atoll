// Переклади Atoll: українська (вихідна), російська, англійська.
// Ключ — український рядок. t('Текст {n}', { n: 5 }) → переклад з підстановкою.
// Спільний для головного процесу (require) і вікон (<script>).
(function (root) {
  const LANGS = [
    { id: 'uk', name: 'Українська', locale: 'uk-UA' },
    { id: 'ru', name: 'Русский', locale: 'ru-RU' },
    { id: 'en', name: 'English', locale: 'en-US' }
  ];

  // [українська, російська, англійська]
  const TR = (root.__ATOLL_TR || []);   // заповнюється нижче у цьому ж файлі

  let lang = 'uk';
  let ru = null, en = null;
  function build() {
    ru = new Map(); en = new Map();
    for (const [u, r, e] of TR) { ru.set(u, r); en.set(u, e); }
  }

  function t(s, vars) {
    if (s === undefined || s === null) return '';
    let out = s;
    if (lang !== 'uk') {
      if (!ru) build();
      const m = lang === 'ru' ? ru : en;
      if (m.has(s)) out = m.get(s);
    }
    if (vars) out = out.replace(/\{(\w+)\}/g, (all, k) => (vars[k] !== undefined ? vars[k] : all));
    return out;
  }

  function setLang(l) { lang = LANGS.some(x => x.id === l) ? l : 'uk'; }
  function getLang() { return lang; }
  function locale() { return (LANGS.find(x => x.id === lang) || LANGS[0]).locale; }

  // Переклад статичної розмітки: текстові вузли, placeholder, title.
  // Елемент із data-i18n-html="ключ" отримує готовий HTML із HTML_BLOCKS.
  function translateDom(rootEl) {
    if (lang === 'uk' || !rootEl) return;
    const walker = rootEl.ownerDocument.createTreeWalker(rootEl, 4 /* NodeFilter.SHOW_TEXT */);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const p = n.parentNode;
      if (!p || p.closest && p.closest('script,style,[data-i18n-html]')) continue;
      const raw = n.nodeValue;
      const key = raw.replace(/\s+/g, ' ').trim();
      if (!key) continue;
      const tr = t(key);
      if (tr !== key) n.nodeValue = raw.replace(raw.trim(), tr);
    }
    rootEl.querySelectorAll('[placeholder],[title]').forEach(el => {
      for (const a of ['placeholder', 'title']) {
        const v = el.getAttribute(a);
        if (v) { const tr = t(v.trim()); if (tr !== v.trim()) el.setAttribute(a, tr); }
      }
    });
    rootEl.querySelectorAll('[data-i18n-html]').forEach(el => {
      const block = HTML_BLOCKS[el.getAttribute('data-i18n-html')];
      if (block && block[lang]) el.innerHTML = block[lang];
    });
  }

  // Блоки з розміткою всередині (жирний текст, посилання)
  const HTML_BLOCKS = root.__ATOLL_HTML || {};

  // Мову вікна передає головний процес у ?lang=…
  try {
    if (typeof location !== 'undefined') {
      const q = new URLSearchParams(location.search).get('lang');
      if (q) setLang(q);
      if (typeof document !== 'undefined') document.documentElement.lang = lang;
    }
  } catch {}

  const api = { t, setLang, getLang, locale, translateDom, LANGS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ATOLL_I18N = api;
})(typeof window !== 'undefined' ? window : globalThis);
