// @ts-check
import { defineConfig } from 'astro/config';
import { recompileOnCompilerChange } from './integrations/recompile-on-compiler-change.mjs';

// Notes are compiled by ./compiler (via src/loaders/scrolls.ts), not by Astro's markdown pipeline.
// Keep this file free of imports from ./compiler (except compiler/paths.mjs via the integration):
// Astro restarts the dev server whenever a file imported by the config changes, which would
// break hot reload while editing the compiler.
export default defineConfig({
  site: 'https://adityakadoo.github.io',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [recompileOnCompilerChange()],
  // The derivation player imports katex lazily, on the first hover over a term. In dev that
  // would be the first time Vite sees it, so it would re-optimise and reload the page under
  // the reader. Prebundling it at startup keeps the first hover quiet.
  vite: { optimizeDeps: { include: ['katex'] } },
});
