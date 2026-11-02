import {
  parseThemeId,
  resolveScheme,
  themeStylesheet,
  toggleScheme,
} from './appearance';
import { site, type ColorScheme } from '../site';

const THEME_KEY = 'scrolls-theme';
const SCHEME_KEY = 'scrolls-scheme';

function prefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function schemeToggleLabel(scheme: ColorScheme): string {
  return scheme === 'dark' ? 'Switch to light appearance' : 'Switch to dark appearance';
}

export function applyTheme(raw: string, persist: boolean): void {
  const id = parseThemeId(raw);
  const root = document.documentElement;
  const stylesheet = document.getElementById('theme-stylesheet') as HTMLLinkElement | null;
  const select = document.getElementById('theme') as HTMLSelectElement | null;

  root.dataset.theme = id;
  if (stylesheet) stylesheet.href = themeStylesheet(id);
  if (select) select.value = id;
  if (persist) localStorage.setItem(THEME_KEY, id);
}

function applyResolvedScheme(scheme: ColorScheme): void {
  const root = document.documentElement;
  const toggle = document.getElementById('scheme-toggle');
  root.dataset.scheme = scheme;
  root.dataset.schemePref = scheme;
  if (toggle) {
    toggle.setAttribute('aria-label', schemeToggleLabel(scheme));
    toggle.setAttribute('aria-pressed', scheme === 'dark' ? 'true' : 'false');
  }
}

function applySystemScheme(): void {
  const root = document.documentElement;
  const toggle = document.getElementById('scheme-toggle');
  const scheme = resolveScheme('system', prefersDark());
  root.dataset.schemePref = 'system';
  root.dataset.scheme = scheme;
  if (toggle) {
    toggle.setAttribute('aria-label', schemeToggleLabel(scheme));
    toggle.setAttribute('aria-pressed', scheme === 'dark' ? 'true' : 'false');
  }
}

function setScrollProgress(): void {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const ratio = max <= 0 ? 0 : Math.min(1, Math.max(0, window.scrollY / max));
  document.documentElement.style.setProperty('--progress', `${(ratio * 100).toFixed(3)}%`);
}

function initChromeScroll(): void {
  const root = document.documentElement;
  let lastY = window.scrollY;

  function syncChrome() {
    const y = Math.max(0, window.scrollY);
    if (root.classList.contains('nav-open') || root.dataset.theme !== 'latex' || y < 24) {
      root.classList.remove('chrome-hidden');
    } else if (y > lastY + 8) {
      root.classList.add('chrome-hidden');
    } else if (y < lastY - 8) {
      root.classList.remove('chrome-hidden');
    }
    lastY = y;
  }

  window.addEventListener('scroll', () => {
    setScrollProgress();
    syncChrome();
  }, { passive: true });
  window.addEventListener('resize', setScrollProgress);
  setScrollProgress();
  syncChrome();
}

export function initAppearance(): void {
  const root = document.documentElement;
  try {
    localStorage.removeItem(SCHEME_KEY);
  } catch {
    /* ignore */
  }
  applyTheme(root.dataset.theme || site.defaultTheme, false);
  const urlScheme = new URLSearchParams(location.search).get('scheme');
  if (urlScheme === 'light' || urlScheme === 'dark') applyResolvedScheme(urlScheme);
  else applySystemScheme();

  document.getElementById('theme')?.addEventListener('change', (event) => {
    applyTheme((event.target as HTMLSelectElement).value, true);
    if (root.dataset.theme !== 'latex') root.classList.remove('chrome-hidden');
  });
  document.getElementById('scheme-toggle')?.addEventListener('click', () => {
    const current = root.dataset.scheme === 'dark' ? 'dark' : 'light';
    applyResolvedScheme(toggleScheme(current));
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (root.dataset.schemePref === 'system') applySystemScheme();
  });

  initChromeScroll();
}
