import { site, type ColorScheme, type SchemePref, type TermView, type ThemeId } from '../site';

export const THEME_IDS = site.themes.map((theme) => theme.id);
export const SCHEME_PREFS = site.schemes.map((scheme) => scheme.id);
export const TERM_VIEWS = site.termViews.map((view) => view.id);

export function isThemeId(value: string): value is ThemeId {
  return site.themes.some((theme) => theme.id === value);
}

export function isSchemePref(value: string): value is SchemePref {
  return site.schemes.some((scheme) => scheme.id === value);
}

export function isTermView(value: string): value is TermView {
  return site.termViews.some((view) => view.id === value);
}

export function parseThemeId(value: string | null | undefined): ThemeId {
  const normalized = value?.toLowerCase() ?? '';
  if (normalized === 'instagram' || normalized === 'modern' || normalized === 'pokedex') {
    return site.defaultTheme;
  }
  return isThemeId(normalized) ? normalized : site.defaultTheme;
}

export function parseSchemePref(value: string | null | undefined): SchemePref {
  const normalized = value?.toLowerCase() ?? '';
  return isSchemePref(normalized) ? normalized : site.defaultScheme;
}

export function parseTermView(value: string | null | undefined): TermView {
  const normalized = value?.toLowerCase() ?? '';
  return isTermView(normalized) ? normalized : site.defaultTermView;
}

export function resolveScheme(pref: SchemePref, prefersDark: boolean): ColorScheme {
  if (pref === 'light' || pref === 'dark') return pref;
  return prefersDark ? 'dark' : 'light';
}

export function toggleScheme(scheme: ColorScheme): ColorScheme {
  return scheme === 'dark' ? 'light' : 'dark';
}

export function themeStylesheet(id: ThemeId): string {
  return `/css/themes/${id}/index.css`;
}
