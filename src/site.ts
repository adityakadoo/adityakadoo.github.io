export const site = {
  title: 'Scrolls',
  description: 'my blogging website',
  author: 'Aditya Kadoo',
  authorEmail: 'aditya1449kadoo@gmail.com',
  since: '2022',
  dateFormat: 'en-CA' as const,
  themes: [
    { id: 'latex', label: 'Latex' },
    { id: 'html', label: 'HTML' },
  ] as const,
  schemes: [
    { id: 'system', label: 'System' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ] as const,
  /** How termlines are shown: input grammar, a code reading, or KaTeX maths. */
  termViews: [
    { id: 'raw', label: 'Raw' },
    { id: 'code', label: 'Code' },
    { id: 'math', label: 'Math' },
  ] as const,
  defaultTheme: 'latex' as const,
  defaultScheme: 'system' as const,
  defaultTermView: 'math' as const,
  footnote:
    'Follow me on <a class="link" href="https://github.com/adityakadoo">GitHub</a> | <a class="link" href="https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>',
};

export type ThemeId = (typeof site.themes)[number]['id'];
export type SchemePref = (typeof site.schemes)[number]['id'];
export type ColorScheme = 'light' | 'dark';
export type TermView = (typeof site.termViews)[number]['id'];
