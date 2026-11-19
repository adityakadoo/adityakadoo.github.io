# The scroll language

A notes-writing language that renders like Markdown and parses like Python. There is no
Markdown syntax: structure comes from indentation and blank lines, and the only meaningful
characters inside a line are five sigils.

This document is the specification and the implementation map. The grammar below is the
normative one; it is the grammar from the design discussion with the holes closed, and each
deviation from the original sketch is marked `[fix]` with the reason.

## 1. Sigils

Five characters carry meaning inside a line, and each needs an identifier touching it:

| Written | Is | Renders as |
| --- | --- | --- |
| `@name` | code | `<code>name</code>` |
| `:name` | emphasis | `<em>name</em>` |
| `#name` | underline | `<u>name</u>` |
| `$name` | a maths symbol | the LaTeX symbol of that name: `$alpha` is α |
| `\name` | maths text | the name itself as inline maths: `\n` is an italic *n* |

A sigil is only a sigil when an identifier touches it, so `# hash`, a lone `@` and a sentence
ending in a colon are all plain text. Everything else is text as well: `**stars**`, backticks,
`(`, `{`, `;`, `-`, `>`, `1.` and `|` are literal characters with no interpretation.

There are no structural characters at all, which is the change from the previous revision.
Brackets, braces, commas and semicolons used to delimit things; now nothing in a line can
delimit anything, because structure never comes from a line's contents.

### The two maths sigils

They differ in what the name is looked up as. `$name` tries `\name` as a LaTeX command, so
`$alpha` is α and `$Sigma` is Σ. `\name` typesets the name itself, so `\n` is a math-italic
*n* and `\x_1` is *x*₁ — the thing you want when a paragraph refers to a variable.

A name KaTeX has no command for, such as `$notasymbol`, falls back to being typeset as the
bare name. It is not reported: a note is written before it is correct, and a stray word is
not worth an error.

### Escapes

`\` followed by a character that cannot start an identifier is an escape producing that
character literally: `\@`, `\:`, `\#`, `\$`, `\\`, and equally `\{` or `\-` for characters
that need no escaping at all.

This is unambiguous because `\` followed by a letter or digit is always maths, and it reads
the way LaTeX already does. A `\` at the end of a line has nothing to escape and is text.

## 2. Grammar

```
prog      : section*

section   : NEWLINE (block NEWLINE)*                a blank line separates one from the next
block     : line | quote | heading | list
line      : word+
quote     : INDENT section DEDENT
heading   : line NEWLINE quote
list      : (line | heading) (NEWLINE (line | heading))+

iden      : [_A-Za-z0-9]+
code      : "@" iden
emph      : ":" iden
underline : "#" iden
math-sym  : "$" iden
math-txt  : "\" iden
escape    : "\" <char not matching [_A-Za-z0-9]>
text      : <run of characters that is none of the above>
word      : iden | code | emph | underline | math-sym | math-txt | escape | text
```

`heading` and the second alternative of `list` are the same production. They are told apart
by how many of them stand together, which is the one rule worth remembering:

| A run of | Becomes |
| --- | --- |
| one line, no body | a paragraph |
| one line owning a body | a heading, the body being its section |
| two or more lines, bodies optional | a list, one item per line |
| an indented body with no line above it | a quote |

A **run** is the lines standing together at one indentation with no blank line between them.
A heading is therefore a list of one, and the way to write one is to leave a blank line above
and below it. A line written directly above an indented block is always a heading, so a quote
needs a blank line (or the start of its section) above it. `[fix]` the sketch wrote
`subsection` in the `list` rule and never defined it; it is `heading`, and a `heading` inside
a list is an item with nested content rather than an entry in the table of contents.

The grammar is ambiguous as written — `a\n  b\nc` could be a `heading` followed by a `line`,
or one `list` of two — and `list` is resolved greedily, which is what makes the table above a
complete description.

## 3. Scopes

A body is the lines indented exactly one level (2 spaces) below their owner, starting on the
very next line. Two spaces is one level; a tab (`S001`), an odd number of spaces (`S002`) or a
jump of more than one level at once (`S003`) is an error.

Coming back out may skip as many levels as it likes, because only going in needs a line to
attach to.

A blank line ends the run it follows. A body may still span one, as long as more of that body
comes after it:

```
title            title
  first            body
                 
  second         after
```

On the left, `title` owns both paragraphs, because the content after the blank line is still
indented. On the right the blank line ends the run, so `title` owns one paragraph and `after`
is a paragraph of its own. The parser implements this by not consuming a blank line until it
has looked past it and found more content at the depth it is reading.

## 4. Rendering

The HTML mirrors what the legacy Markdown pipeline produced, so the existing stylesheet
applies unchanged. The page title is the `<h1>`, so the outermost heading is an `<h2>` and
each level of nesting goes one deeper.

| Node | HTML |
| --- | --- |
| line | `<p>` |
| list | `<ul>` with one `<li>` per item, a body nested inside its `<li>` |
| quote | `<blockquote>` |
| heading | `<h2>`…`<h6>` with a slug as `id`, wrapped in a `<section>` at the top level |

Past `h6` the tag clamps and `aria-level` carries the real depth, so a screen reader still
gets the structure. Slugs come from `github-slugger`, which makes a repeated title unique by
suffixing it.

Every heading is reported to the host as `{ depth, text, slug, html }` for the table of
contents: `text` is the line as plain text, `html` the same line with its sigils rendered.

Text is always escaped, because no character in a line is markup. Spacing inside a line is
copied from the source, using the whitespace each token recorded in front of itself, so a
line reads back exactly as it was written.

`katex` renders the two maths sigils at compile time, so the page ships no JavaScript for it.

## 5. Component map

```mermaid
flowchart TD
  src["note.scroll"] --> lines["lines.ts<br/>physical lines, indent depth"]
  lines --> parse["parse.ts<br/>runs, bodies, blank lines"]
  parse --> tok["tokens.ts<br/>sigils, idens, escapes, text"]
  parse --> ast["ast.ts<br/>Document tree"]
  tok --> ast
  ast --> rend["render.ts<br/>HTML + slugs + KaTeX"]
  rend --> idx["index.ts<br/>diagnostics, error box"]
```

| File | Role |
| --- | --- |
| `lines.ts` | Splits physical lines, counts leading spaces, flags tabs. The pre-lexer; indentation is validated by the parser, not here. |
| `tokens.ts` | The lexer. Scans one line into `code`, `emph`, `underline`, `mathsym`, `mathtxt`, `iden` and `text` (escapes included), each with its line, its `[start, end)` offsets and the whitespace in front of it. It knows no structure, because a line has none. |
| `ast.ts` | Four block kinds — `line`, `heading`, `quote`, `list` — plus `ListItem`. Every node keeps the tokens it was written with and the lines it spans. |
| `parse.ts` | Recursive descent on indentation. `blocks(depth)` reads runs until a line shallower than `depth` and returns; `run(depth)` collects the lines of one run with their bodies and decides, from how many there are, whether they make a paragraph, a heading or a list. Validating indentation and refusing to consume the blank lines before a dedent are the two subtle parts. |
| `render.ts` | A pure function from tree to HTML: the four block renderings, the five inline ones, slugs, and the heading list for the table of contents. |
| `errors.ts` | The three codes below, and `ScrollError`. |
| `index.ts` | Orchestration, diagnostic conversion, the in-page error box. |
| `types.ts` | The `CompiledNote` contract. `extra` carries the compiler's name and the tree. `SCHEMA_VERSION` is 6. |

Nothing outside `compiler/scroll/` changes beyond `extra` in `compiler/index.ts` and the
version in `types.ts`. `compiler/project.ts`, `src/loaders/scrolls.ts` and the dev-reload
integration are written against the `CompiledNote` contract and are indifferent to how the
language works.

### Diagnostic codes

There is one error discipline, because there is one kind of error. Nothing inside a line can
be malformed — every character is either a sigil with a name touching it or plain text — so
the only way to write something unreadable is to indent it wrongly, and a file whose
indentation is wrong leaves no tree to carry on with. The first problem stops the compile and
the page shows that error in place of the note.

| Code | Meaning |
| --- | --- |
| `S001` | a tab in indentation |
| `S002` | indentation that is not a whole number of levels |
| `S003` | indentation that jumps more than one level at once |

`S004` through `S024`, and every `D` code, are retired and must not be reused. They belonged
to the formal layer — definitions, terms, types, name resolution — which this language does
not have. Reusing a number would make an old diagnostic in a cache or a log mean something
new.

## 6. Deliberate open points

These are decisions taken here that are cheap to reverse:

- `iden` is `[_A-Za-z0-9]+` as specified, which is ASCII only and admits `123` as a name.
  One regex in `tokens.ts` changes it back to `/[\p{L}\p{N}_]+/u`.
- A sigil takes one identifier, so there is no way to mark up a phrase: `@two words` is code
  around `two` and then the word `words`. A bracketed form, `@{two words}`, would need
  brackets to be structural again.
- A body must start on the line directly below its owner, with no blank line between.
- Prose runs of two or more lines render as lists, so two consecutive sentences become two
  bullets unless a blank line separates them. This is the rule most likely to surprise.
- Ordered lists, tables, images, code blocks and links have no syntax at all.
- A heading inside a list item is an item with nested content, not a heading, but a heading
  nested deeper inside that item's body is a heading again and does reach the table of
  contents.
- Nothing is a link, including a heading: the slug exists for the table of contents and for
  an external anchor, and there is no way to write a cross-reference in the language.
- A maths name KaTeX does not know falls back silently. Reporting it would mean a second
  error discipline, since it leaves a perfectly good tree.
