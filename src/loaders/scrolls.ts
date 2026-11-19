/**
 * Astro content loader that runs every note through the compiler.
 *
 * This is the ONLY file that knows about both Astro and the compiler. It:
 *   1. discovers note files in `<contentRoot>/<collection>`
 *   2. calls `compileNote` on each
 *   3. writes the result into Astro's content store (`rendered` = compiled HTML, so
 *      pages keep using `render(entry)` unchanged)
 *   4. in dev, watches the files (and their `deps`) and recompiles on change, which is
 *      what keeps hot reload working
 */
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Loader } from 'astro/loaders';
import {
  compileNote,
  isNoteFile,
  listNoteFiles,
  readNoteSource,
  SCHEMA_VERSION,
  sourceFingerprint,
  type CompiledNote,
} from '../../compiler';

export interface ScrollsLoaderOptions {
  /** Content root relative to the project, e.g. `src/content`. The collection name is the subfolder. */
  contentRoot: string;
}

export function scrollsLoader({ contentRoot }: ScrollsLoaderOptions): Loader {
  return {
    name: 'scrolls-loader',
    async load({ collection, config, store, parseData, generateDigest, logger, watcher }) {
      const projectRoot = fileURLToPath(config.root);
      const root = join(projectRoot, contentRoot);
      const collectionDir = join(root, collection);

      /** file path -> entry id, so deletes and renames can find the entry. */
      const fileToId = new Map<string, string>();
      /** dependency path -> note paths that must recompile when it changes. */
      const dependents = new Map<string, Set<string>>();
      const untouched = new Set(store.keys());
      const fingerprint = generateDigest(sourceFingerprint(projectRoot));

      function report(compiled: CompiledNote) {
        for (const d of compiled.diagnostics) {
          const where = d.span ? `${d.span.file}:${d.span.start.line}:${d.span.start.column} ` : '';
          const line = `${where}${d.code}: ${d.message}`;
          if (d.severity === 'error') logger.error(line);
          else if (d.severity === 'warning') logger.warn(line);
          else logger.info(line);
        }
      }

      function trackDeps(path: string, deps: string[]) {
        for (const set of dependents.values()) set.delete(path);
        for (const dep of deps) {
          if (!dependents.has(dep)) dependents.set(dep, new Set());
          dependents.get(dep)!.add(path);
          watcher?.add(dep);
        }
      }

      async function sync(path: string) {
        const source = readNoteSource(projectRoot, root, collection, path);
        // The digest covers the compiler's own source, so a persisted store never outlives the code that built it.
        const digest = generateDigest(`${SCHEMA_VERSION}\n${fingerprint}\n${source.raw}`);
        const existing = store.get(source.id);
        untouched.delete(source.id);
        fileToId.set(path, source.id);
        if (existing?.digest === digest && existing.filePath === source.file) {
          const cached = existing.rendered?.metadata?.compiled as { deps?: string[] } | undefined;
          trackDeps(path, cached?.deps ?? []);
          return;
        }

        const compiled = await compileNote(source);
        report(compiled);
        // Dev shows errors in the page and keeps going; a build must not ship a broken note.
        if (!watcher && compiled.diagnostics.some((d) => d.severity === 'error')) {
          throw new Error(`${source.file} has compile errors (see above)`);
        }
        trackDeps(path, compiled.deps);

        const data = await parseData({ id: source.id, data: compiled.meta, filePath: path });
        store.set({
          id: source.id,
          data,
          body: compiled.body,
          filePath: source.file,
          digest,
          rendered: {
            html: compiled.html,
            metadata: {
              headings: compiled.headings,
              frontmatter: compiled.meta,
              // Everything the host does not interpret yet, for pages/components that want it.
              compiled: {
                diagnostics: compiled.diagnostics,
                deps: compiled.deps,
                extra: compiled.extra,
              },
            },
          },
        });
      }

      for (const path of listNoteFiles(root, collection)) {
        try {
          await sync(path);
        } catch (error) {
          if (!watcher) throw error;
          logger.error(`Error compiling ${relative(projectRoot, path)}: ${(error as Error).message}`);
        }
      }
      for (const id of untouched) store.delete(id);

      if (!watcher) return;

      const inCollection = (path: string) =>
        isNoteFile(path) && !relative(collectionDir, path).startsWith('..');

      async function onChange(path: string) {
        const targets = new Set<string>(dependents.get(path) ?? []);
        if (inCollection(path)) targets.add(path);
        for (const target of targets) {
          try {
            await sync(target);
          } catch (error) {
            logger.error(`Error compiling ${relative(projectRoot, target)}: ${(error as Error).message}`);
          }
        }
      }

      watcher.add(collectionDir.split(sep).join('/'));
      watcher.on('change', onChange);
      watcher.on('add', onChange);
      watcher.on('unlink', (path) => {
        const id = fileToId.get(path);
        if (id) {
          store.delete(id);
          fileToId.delete(path);
        }
      });
    },
  };
}
