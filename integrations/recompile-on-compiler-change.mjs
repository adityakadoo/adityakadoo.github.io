// Dev-only: when compiler source changes, make Astro reload the content config and
// recompile every note.
//
// Why this is needed: the content loader holds the compiler in memory. Astro re-syncs
// content when a note changes (the loader's own watcher handles that) or when
// `content.config.ts` changes, but not when a module the loader imported changes. Touching
// the config file is the trigger Astro already understands; Vite has by then invalidated
// the changed modules, so the reload picks up fresh compiler code. Astro then needs an
// explicit `refreshContent` because the config's digest is unchanged.
//
// This file must not import anything from ./compiler except `paths.mjs` (see that file).
import { utimesSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { COMPILER_SOURCE_PATHS } from '../compiler/paths.mjs';

export function recompileOnCompilerChange() {
  return {
    name: 'scrolls-recompile-on-compiler-change',
    hooks: {
      'astro:server:setup': ({ server, logger, refreshContent }) => {
        const root = server.config.root;
        const watched = COMPILER_SOURCE_PATHS.map((p) => resolve(root, p));
        const contentConfig = resolve(root, 'src/content.config.ts');
        let timer;

        server.watcher.add(watched);
        server.watcher.on('change', (file) => {
          const hit = watched.some((p) => file === p || file.startsWith(p + sep));
          if (!hit) return;
          clearTimeout(timer);
          timer = setTimeout(() => {
            logger.info(`compiler source changed (${file.slice(root.length + 1)}), recompiling all notes`);
            // 1. Touch the config so Astro reloads it; Vite has already invalidated the changed
            //    modules, so the reloaded loader closes over fresh compiler code.
            const now = new Date();
            utimesSync(contentConfig, now, now);
            // 2. Astro only re-syncs when the config's *content* digest changes, so ask for it.
            //    `sync` waits if the config is still loading.
            setTimeout(() => refreshContent?.({}), 300);
          }, 150);
        });
      },
    },
  };
}
