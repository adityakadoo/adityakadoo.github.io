/**
 * The compiler's public contract.
 *
 * Everything here is plain, JSON-serializable data: no functions, classes, Maps or
 * framework types. That is what lets the same output be cached on disk, stored in
 * Astro's content store, shipped to the browser, or consumed by another host.
 *
 * Rule: the compiler never imports from `astro`, `astro:*` or `src/`.
 */

/** Bump when the shape of `CompiledNote` changes incompatibly (invalidates caches). */
export const SCHEMA_VERSION = 7;

/** A half-open range in the source text. Lines and columns are 1-based. */
export interface Span {
  file: string;
  start: { line: number; column: number; offset: number };
  end: { line: number; column: number; offset: number };
}

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  /** Stable machine-readable code, e.g. `E0001`; makes diagnostics filterable. */
  code: string;
  message: string;
  span?: Span;
  /** Optional suggestion on how to fix it. */
  hint?: string;
}

export interface Heading {
  /** Rendered level: 2 for a top-level heading (the page title is the h1). */
  depth: number;
  /** Plain text (math as TeX source). */
  text: string;
  slug: string;
  /** Inline HTML label with typeset math, for tables of contents. */
  html?: string;
}

/** Where a note sits in the project, independent of how a host routes it. */
export interface NoteRef {
  /** Collection (top-level folder under the content root), e.g. `courses`. */
  collection: string;
  /** Stable id within the collection, e.g. `automata_theory`. */
  id: string;
  /** Source path relative to the project root, posix separators. */
  file: string;
}

/**
 * Result of compiling one note. This is the single hand-off between the compiler
 * and any host (Astro today, something else tomorrow).
 *
 * Fields are grouped by who consumes them:
 *  - `meta`/`body`      : the parsed source, as the host's schema validation needs it
 *  - `html`/`headings`  : what the host renders
 *  - `diagnostics`      : what the host reports (dev overlay, CI failure)
 *  - `deps`             : what the host watches, so imports trigger recompiles
 *  - `extra`            : whatever else a front end has to offer. For scroll notes, which
 *                         compiler ran and the syntax tree. See `SCHEMA_VERSION`
 */
export interface CompiledNote {
  schemaVersion: typeof SCHEMA_VERSION;
  ref: NoteRef;

  /** Parsed frontmatter, untouched. The host validates it against its own schema. */
  meta: Record<string, unknown>;
  /** Source text after the frontmatter, trimmed. */
  body: string;

  /** Rendered HTML fragment for the note body (no `<html>`/`<body>` wrapper). */
  html: string;
  headings: Heading[];

  diagnostics: Diagnostic[];
  /** Absolute paths of other source files this note depends on. */
  deps: string[];

  /** Namespaced, additive, versioned payloads from compiler stages (formal layer, ...). */
  extra: Record<string, unknown>;
}

/** A note source file discovered on disk, before compilation. */
export interface NoteSource extends NoteRef {
  /** Absolute path. */
  path: string;
  raw: string;
}
