/**
 * Project layout: where notes live and how a file maps to a stable id.
 * Pure Node (fs/path); no host knowledge.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { slug as githubSlug } from 'github-slugger';
import { COMPILER_SOURCE_PATHS } from './paths.mjs';
import type { NoteSource } from './types';

/** `.md` notes use the legacy pipeline by default; `.scroll` notes use the new language. */
export const NOTE_EXTENSIONS = ['.md', '.scroll'];

/**
 * `operating_systems/index.md` -> `operating_systems`, `Foo Bar.md` -> `foo-bar`.
 * Matches Astro's glob-loader ids so existing URLs and `getEntry` calls keep working.
 */
export function idFromPath(pathInCollection: string): string {
  const withoutExt = pathInCollection.replace(/\.[^./\\]+$/, '');
  return withoutExt
    .split(/[\\/]/)
    .map((segment) => githubSlug(segment))
    .join('/')
    .replace(/\/index$/, '');
}

export function isNoteFile(path: string): boolean {
  return NOTE_EXTENSIONS.some((ext) => path.endsWith(ext));
}

/** Absolute paths of every note file under `<contentRoot>/<collection>`. */
export function listNoteFiles(contentRoot: string, collection: string): string[] {
  const base = join(contentRoot, collection);
  let entries: string[];
  try {
    entries = readdirSync(base, { recursive: true, encoding: 'utf8' });
  } catch {
    return [];
  }
  return entries
    .filter(isNoteFile)
    .map((rel) => join(base, rel))
    .sort();
}

/** Read a note from disk and work out its collection and id. */
export function readNoteSource(
  projectRoot: string,
  contentRoot: string,
  collection: string,
  path: string,
): NoteSource {
  const inCollection = relative(join(contentRoot, collection), path);
  return {
    collection,
    id: idFromPath(inCollection),
    file: relative(projectRoot, path).split(sep).join('/'),
    path,
    raw: readFileSync(path, 'utf8'),
  };
}

/**
 * Cheap fingerprint of everything that determines compiler output (mtime + size of each
 * source file). Hosts mix it into cache keys so a persisted cache never serves output
 * produced by older compiler code.
 */
export function sourceFingerprint(projectRoot: string): string {
  const parts: string[] = [];
  const visit = (path: string) => {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(path, name));
    } else {
      parts.push(`${path}:${stat.mtimeMs}:${stat.size}`);
    }
  };
  for (const p of COMPILER_SOURCE_PATHS) visit(join(projectRoot, p));
  return parts.join('\n');
}
