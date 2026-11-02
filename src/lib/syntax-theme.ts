/** Shiki theme whose colors are CSS variables, so highlighting follows the active site theme. */
export const scrollsSyntaxTheme = {
  name: 'scrolls-syntax',
  type: 'light',
  colors: {
    'editor.foreground': 'var(--text)',
    'editor.background': 'var(--bg-code)',
  },
  tokenColors: [
    {
      scope: ['comment', 'punctuation.definition.comment', 'string.comment'],
      settings: { foreground: 'var(--syntax-comment)', fontStyle: 'italic' },
    },
    {
      scope: ['string', 'string.quoted', 'string.template', 'punctuation.definition.string'],
      settings: { foreground: 'var(--syntax-string)' },
    },
    {
      scope: [
        'keyword',
        'keyword.control',
        'keyword.operator',
        'storage',
        'storage.type',
        'storage.modifier',
      ],
      settings: { foreground: 'var(--syntax-keyword)', fontStyle: 'bold' },
    },
    {
      scope: ['constant.numeric', 'constant.language', 'constant.character', 'constant.other'],
      settings: { foreground: 'var(--syntax-number)' },
    },
    {
      scope: ['entity.name.function', 'support.function', 'meta.function-call'],
      settings: { foreground: 'var(--syntax-function)' },
    },
    {
      scope: ['entity.name.type', 'entity.name.class', 'support.class', 'support.type'],
      settings: { foreground: 'var(--syntax-type)', fontStyle: 'italic' },
    },
    {
      scope: ['variable', 'variable.other', 'variable.parameter'],
      settings: { foreground: 'var(--text)' },
    },
    {
      scope: ['punctuation', 'meta.brace'],
      settings: { foreground: 'var(--text-muted)' },
    },
  ],
};
