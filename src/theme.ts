export type Theme = 'dark' | 'light';
export function getTheme(): Theme { try { return localStorage.getItem('et_theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } }
export function setTheme(t: Theme) {
  try { localStorage.setItem('et_theme', t); } catch { /* ignore */ }
  document.documentElement.setAttribute('data-theme', t);
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', t === 'dark' ? '#1f2327' : '#f6f8f4');
}
setTheme(getTheme());
