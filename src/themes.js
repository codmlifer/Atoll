// Теми MyLand. Файл спільний для головного процесу (require) і вікон (<script>).
(function (root) {
  const THEMES = [
    {
      id: 'classic', name: 'Класична',
      bg: '#050506', base: '#050506',
      fg: '#f5f5f7', dim: 'rgba(245,245,247,.55)', faint: 'rgba(245,245,247,.12)',
      border: 'rgba(255,255,255,.05)', accent: '#4ade80', light: false
    },
    {
      id: 'graphite', name: 'Графіт',
      bg: 'linear-gradient(180deg,#2a2a31,#1a1a1f)', base: '#1f1f25',
      fg: '#f2f2f5', dim: 'rgba(242,242,245,.55)', faint: 'rgba(242,242,245,.12)',
      border: 'rgba(255,255,255,.10)', accent: '#a5b4fc', light: false
    },
    {
      id: 'glass', name: 'Скло',
      bg: 'linear-gradient(180deg,rgba(60,60,72,.62),rgba(24,24,30,.62))', base: '#26262e',
      fg: '#ffffff', dim: 'rgba(255,255,255,.62)', faint: 'rgba(255,255,255,.16)',
      border: 'rgba(255,255,255,.22)', accent: '#7dd3fc', light: false
    },
    {
      id: 'light', name: 'Світла',
      bg: 'linear-gradient(180deg,#ffffff,#eeeef2)', base: '#f4f4f6',
      fg: '#111114', dim: 'rgba(17,17,20,.55)', faint: 'rgba(17,17,20,.08)',
      border: 'rgba(0,0,0,.08)', accent: '#2563eb', light: true
    },
    {
      id: 'neon', name: 'Неон',
      bg: 'radial-gradient(120% 140% at 50% 0%,#1a0630,#07020f)', base: '#0d0418',
      fg: '#fdf4ff', dim: 'rgba(253,244,255,.6)', faint: 'rgba(240,171,252,.16)',
      border: 'rgba(240,171,252,.45)', accent: '#f0abfc', light: false, neon: true
    },
    {
      id: 'ocean', name: 'Океан',
      bg: 'linear-gradient(135deg,#06283d,#031a2b)', base: '#05223a',
      fg: '#e0f2fe', dim: 'rgba(224,242,254,.6)', faint: 'rgba(224,242,254,.12)',
      border: 'rgba(56,189,248,.18)', accent: '#38bdf8', light: false
    },
    {
      id: 'sunset', name: 'Захід сонця',
      bg: 'linear-gradient(135deg,#2b0f1f,#2b1406)', base: '#2a1212',
      fg: '#fff1e6', dim: 'rgba(255,241,230,.6)', faint: 'rgba(255,241,230,.12)',
      border: 'rgba(251,146,60,.2)', accent: '#fb923c', light: false
    },
    {
      id: 'forest', name: 'Ліс',
      bg: 'linear-gradient(135deg,#0d2216,#07140c)', base: '#0a1a10',
      fg: '#ecfdf5', dim: 'rgba(236,253,245,.6)', faint: 'rgba(236,253,245,.12)',
      border: 'rgba(134,239,172,.16)', accent: '#86efac', light: false
    }
  ];

  const MUSIC_STYLES = [
    { id: 'off',    name: 'Вимкнено' },
    { id: 'colors', name: 'Кольори обкладинки' },
    { id: 'full',   name: 'Кольори + ритм і настрій' }
  ];

  const api = { THEMES, MUSIC_STYLES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MYLAND_THEMES = api;
})(typeof window !== 'undefined' ? window : globalThis);
