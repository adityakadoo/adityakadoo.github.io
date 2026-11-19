/**
 * `npm run compile -- <path/to/note.md> [--html]`
 * Compiles one note with no Astro involved. Prints the CompiledNote as JSON,
 * or just the HTML with --html.
 */
import { basename, dirname, relative, resolve } from 'node:path';
import { compileNote, readNoteSource } from './index';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
if (!target) {
  console.error('usage: compile <path/to/note.md> [--html]');
  process.exit(1);
}

const projectRoot = process.cwd();
const contentRoot = resolve(projectRoot, 'src/content');
const path = resolve(projectRoot, target);
const collection = relative(contentRoot, path).split(/[\\/]/)[0] ?? basename(dirname(path));

const compiled = await compileNote(readNoteSource(projectRoot, contentRoot, collection, path));
console.log(args.includes('--html') ? compiled.html : JSON.stringify(compiled, null, 2));
const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
process.exit(errors.length ? 1 : 0);
