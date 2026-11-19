// Source paths (relative to the project root) whose contents determine compiler output.
// Plain JS with no imports on purpose: `astro.config.mjs` imports this through the dev
// integration, and everything the config imports restarts the dev server when it changes.
//
// The `src/...` entries are the legacy markdown pipeline's dependencies. Remove them
// together with `compiler/legacy/` once the real parser lands.
export const COMPILER_SOURCE_PATHS = [
  'compiler',
  'src/plugins',
  'src/lib/content-ir',
  'src/lib/diagrams',
];
