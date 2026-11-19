# The scroll language

A notes-writing language that renders like Markdown and parses like Python, with the untyped
lambda calculus in it. There is no Markdown syntax: structure comes from indentation and
blank lines, and the only meaningful characters inside a line are four sigils.

This document is the specification and the implementation map. The grammar below is the
normative one; it is the grammar from the design discussion with the holes closed, and each
deviation from the original sketch is marked `[fix]` with the reason.

## 1. Sigils

Four characters carry meaning inside a line, and each needs an identifier touching it:

| Written | Is | Renders as |
| --- | --- | --- |
| `@name` | a constant | `<strong>name</strong>`; in maths, the name in bold |
| `:name` | emphasis | `<em>name</em>` |
| `#name` | underline | `<u>name</u>` |
| `\name` | a lambda | a binder in a term; in prose, the name set as maths |

`@name` is a constant wherever it appears. In a term it is called, so it carries the brackets
of its arguments; in prose it is only the name of one, set bold. There is no inline code in
the language — a note about the lambda calculus has constants in it far more often than it
has code.

A sigil is only a sigil when an identifier touches it, so `# hash`, a lone `@` and a sentence
ending in a colon are all plain text.

Four characters are structural rather than naming, because a term needs them: `(` and `)`
bracket part of one, `,` separates the arguments of a call, and `=` at the start of a line
says the rest of it is one. They are tokens everywhere, but only a term gives them a meaning;
in prose they print as themselves, so `(brackets)`, a comma and a stray `=` need no escape.

Everything else is text: `**stars**`, backticks, `{`, `;`, `-`, `>`, `1.` and `|` are literal
characters with no interpretation.

### How a name is set

One rule covers every `\name`, every variable in a term and every constant, and it depends
only on what the name looks like:

| The base is | Set as | Example |
| --- | --- | --- |
| one character | an italic variable | `\l_1` is *l*₁ |
| a LaTeX command | the symbol it stands for | `\lambda_1` is λ₁ |
| anything else | upright text | `\lamb_1` is lamb₁ |

Everything after the first underscore is a subscript, set by the same three rules. That is
not only for looks: when reduction renames a binder it counts up from the name it came from,
so an `x` that had to move out of the way becomes `x_1` and still reads as the `x` it was.

A **constant** takes the same three rules and is then set bold — `\boldsymbol{}` over the
first two, `\textbf{}` over the third, and the subscript along with it. Bold adds weight
without changing the shape, so `@F` is the `F` a variable would be and `@Succ` is the
`Succ` a long name would be, only heavier. That is the same weight `@name` carries in prose,
which is the point: a constant looks like a constant in a definition head, in a call and in
a sentence alike.

A single character is never looked up as a command, deliberately: `\P` is a command in LaTeX,
but a variable called `P` is far more likely than a pilcrow. A longer name KaTeX has no
command for falls back to `\text{}` rather than being reported — a note is written before it
is correct, and a stray word is not worth an error.

### Escapes

`\` followed by a character that cannot start an identifier is an escape producing that
character literally: `\@`, `\:`, `\#`, `\\`, `\(`, `\=`, and equally `\{` or `\-` for
characters that need no escaping at all.

This is unambiguous because `\` followed by a letter or digit is always a lambda, and it
reads the way LaTeX already does. A `\` at the end of a line has nothing to escape and is
text. `\=` is the one escape a paragraph is likely to need, since a line starting with a bare
`=` is a term.

## 2. Grammar

```
prog      : section*

section   : NEWLINE (block NEWLINE)*                a blank line separates one from the next
block     : line | quote | heading | list | termline | defn
line      : word+
quote     : INDENT section DEDENT
heading   : line NEWLINE quote
list      : (line | heading) (NEWLINE (line | heading))+

defn      : const params NEWLINE quote              a descriptive definition
params    : "(" ")" | "(" iden ("," iden)* ")"      names only, in the head

termline  : "=" term
term      : iden                                    a variable
          | "(" term ")"                            bracketing only
          | term term                               application, associating left
          | lambda term                             abstraction, body extending maximally right
          | const tuple                             a call; the name must be in Δ, with this arity
tuple     : "(" ")" | "(" term ("," term)* ")"      any terms, in a call

iden      : [_A-Za-z0-9]+
const     : "@" iden
emph      : ":" iden
underline : "#" iden
lambda    : "\" iden
escape    : "\" <char not matching [_A-Za-z0-9]>
text      : <run of characters that is none of the above>
word      : iden | const | emph | underline | lambda | escape | text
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

A `termline` takes no part in any of that. It is not a `line`, so it cannot be an item of a
`list`, which means it ends whichever run it lands in; and it has no `quote` after it, so
anything indented below it is `S003`. A term ends with its line.

Nor does a `defn`. A line is a definition when it is a `const` with brackets touching it
*and* it owns a body; the same line with no body is an ordinary paragraph naming a constant. The
head takes names and nothing else, and nothing else belongs on it (`S032`). There is no blank
line between a head and its body — a definition is the two together — so a blank line there
is `S032` as well, rather than quietly making the head a paragraph and the body a quote.

Inside a term, application associates to the left, so `f g x` is `(f g) x`, and a binder's
body is the rest of its context, so `\x f x` is `λx.(f x)` and `(\x f) x` is how to stop it.
Brackets do nothing but group. A call carries its own brackets, which makes it self-delimiting
and so never in need of more around it; `@F` without them is `S029`. A term contains names,
brackets, application, binders and calls and nothing else, so an operator in one, or a comma
where there is nothing to separate, is `S028`.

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

## 3a. The delta context

A definition puts its constant in **Δ**, the constants a term can see. Scope is lexical and
deliberately plain:

- A definition is visible to everything after it in the scope it was written in, and to
  everything nested inside that.
- It is not visible before itself. A definition's body is parsed in the scope its head stands
  in, *without* the constant, which is what rules recursion out — there is no fixed point
  operator in the language, so a recursive definition would be a non-terminating unfold with
  nothing to stop it.
- What a body defines stays in that body. Entering a body copies Δ.

Exactly one `termline` among a body's direct blocks is the constant's right-hand side. Two is
`S033`, because which of them defines it is unclear. **None is allowed**: the definition still
reads as a description, but there is nothing for a call to unfold to, so the name never
enters Δ and calling it is `S030`, the same error as calling a name nobody wrote.

A call is checked only in a `termline`: a name not in Δ is `S030` and a wrong argument count
is `S031`. Prose is never checked, because prose only ever mentions a name.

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
| term | `<div class="derivation">`, holding one `<div class="derivation-step">` per line |
| defn | `<div class="definition">` holding a `<p class="definition-head">` and a `<blockquote class="definition-body">` |

Past `h6` the tag clamps and `aria-level` carries the real depth, so a screen reader still
gets the structure. Slugs come from `github-slugger`, which makes a repeated title unique by
suffixing it.

Every heading is reported to the host as `{ depth, text, slug, html }` for the table of
contents: `text` is the line as plain text, `html` the same line with its sigils rendered.

Text is always escaped, because no character in a line is markup. Spacing inside a line is
copied from the source, using the whitespace each token recorded in front of itself, so a
line reads back exactly as it was written.

### Derivations

A term renders as **one** box, the box a block of display maths gets, with a line per step
inside it. Every line is left-aligned in one column so the `=` of each step sits under the
`=` of the one before it, and the first line carries a `\phantom{{}={}}` so it lines up with
the steps that follow.

Each line is rendered as *inline* maths even though the block is display maths. That is not
an accident: `displayMode` wraps its output in a `.katex-display`, and both themes give that
a border, a background and padding, so a derivation would come out as a stack of boxes
rather than one box with lines in it. The box belongs to the block; the lines are plain.

**The reduction runs in the browser**, not here. The block carries its term as JSON in
`data-term` and, in `data-delta`, the definitions that term can reach — the transitive
closure, not everything in scope, because that is exactly what the reduction needs and
nothing more. `src/components/lambda-terms.ts` takes over: a notch of wheel with the
pointer over the block reduces the term once and appends the result, scrolling back takes the
last line off, and when there is nothing left to do the wheel is let go and the page scrolls
as it always did. Arrow keys do the same thing when the block has focus. The reducer and
KaTeX are loaded on the first hover, so a page with no term on it costs nothing.

What is rendered at build time is the first line, which is what a reader with no JavaScript
sees and keeps.

Reduction is beta **and delta**. A call whose definition is in Δ is a redex on the same
footing as an application of a lambda, so one leftmost-outermost order runs over both and a
constant unfolds before anything inside its own arguments is touched. Unfolding puts the
arguments in for the parameters *all at once*; done one after another, the second substitution
could reach into what the first had put there.

Reduction is **unbounded**, because a term with a normal form should always be able to reach
it. Two other things are bounded so that a term without one cannot take the tab down:

- `MAX_NODES`, the size of a single term. One step can square a term — Church three cubed is
  three to the twenty-seventh — and past this the derivation stops rather than spending the
  next minute allocating and typesetting.
- `MAX_KEPT`, the number of lines retained. Older ones are dropped, with a `⋮` left in their
  place, so the DOM and the history stay a fixed size however far you scroll. Rewinding
  reaches back as far as what is kept and no further, which is the price of not capping the
  number of steps. It also keeps the block shorter than the window, which matters for a term
  that never terminates: the wheel is only taken while the pointer is over the block, so
  there has to be page left around it to scroll away with.

`katex` renders prose maths and the first line of each derivation at compile time. It is the
one thing the browser loads, and only when a reader touches a term.

## 5. Component map

```mermaid
flowchart TD
  src["note.scroll"] --> lines["lines.ts<br/>physical lines, indent depth"]
  lines --> parse["parse.ts<br/>runs, bodies, blank lines"]
  parse --> tok["tokens.ts<br/>sigils, idens, escapes, text"]
  parse --> term["term.ts<br/>term grammar, substitution, beta"]
  parse --> ast["ast.ts<br/>Document tree"]
  tok --> ast
  term --> ast
  ast --> rend["render.ts<br/>HTML + slugs"]
  rend --> tex["tex.ts<br/>names and terms as TeX, via KaTeX"]
  tex --> term
  rend --> idx["index.ts<br/>diagnostics, error box"]
  term --> client["lambda-terms.ts<br/>reduction in the browser"]
  tex --> client
```

| File | Role |
| --- | --- |
| `lines.ts` | Splits physical lines, counts leading spaces, flags tabs. The pre-lexer; indentation is validated by the parser, not here. |
| `tokens.ts` | The lexer. Scans one line into `const`, `emph`, `underline`, `lambda`, `iden`, `text` (escapes included) and the four structural characters, each with its line, its `[start, end)` offsets and the whitespace in front of it. It knows no structure, because a line has none. |
| `ast.ts` | Six block kinds — `line`, `heading`, `quote`, `list`, `term`, `defn` — plus `ListItem`. Every prose node keeps the tokens it was written with and the lines it spans; a `term` node keeps a parsed `Term` and the Δ it can reach, and a `defn` keeps its name, its parameters, its body and its right-hand side. |
| `term.ts` | The untyped lambda calculus with constants: the `Term` type, `Delta`, the term parser, free variables, simultaneous capture-avoiding substitution, `reachable`, `size`, and `reduceOnce` — one leftmost-outermost step, beta or delta, or nothing when the term is in normal form. Plain data and plain functions, because this module runs at build time *and* in the browser, and a `Term` has to survive `JSON.stringify` to get from one to the other. |
| `tex.ts` | A name to TeX by the three rules of §1, and a term to TeX with only the brackets that change the reading. Also the two KaTeX calls, which are the only place the renderer and the browser touch KaTeX. |
| `parse.ts` | Recursive descent on indentation, carrying Δ. `blocks(depth, scope)` reads runs until a line shallower than `depth` and returns; `run(depth, scope)` collects the lines of one run with their bodies and decides, from how many there are, whether they make a paragraph, a heading or a list. Validating indentation, refusing to consume the blank lines before a dedent, and adding a definition to the scope only after its own body is parsed are the three subtle parts. |
| `render.ts` | A pure function from tree to HTML: the six block renderings, the four inline ones, slugs, and the heading list for the table of contents. A term block gets its first line rendered, and its term and Δ serialised for the client. |
| `src/components/lambda-terms.ts` | Not part of the compiler. The wheel handler, the step/rewind logic and the two memory bounds. It imports `term.ts` and `tex.ts` dynamically, so they are one implementation used in two places rather than two that can drift. |
| `errors.ts` | The codes below, and `ScrollError`. |
| `index.ts` | Orchestration, diagnostic conversion, the in-page error box. |
| `types.ts` | The `CompiledNote` contract. `extra` carries the compiler's name and the tree. `SCHEMA_VERSION` is 7. |

Nothing outside `compiler/scroll/` changes beyond `extra` in `compiler/index.ts` and the
version in `types.ts`. `compiler/project.ts`, `src/loaders/scrolls.ts` and the dev-reload
integration are written against the `CompiledNote` contract and are indifferent to how the
language works.

### Diagnostic codes

There is one error discipline. Problems come from three places — indentation anywhere, a term
that does not parse, and a term that parses but calls a constant nothing defines — and nothing
else can be wrong, because every character of prose is either a sigil with a name touching it
or plain text. A file with either problem
leaves no tree to carry on with, so the first one stops the compile and the page shows that
error in place of the note.

| Code | Meaning |
| --- | --- |
| `S001` | a tab in indentation |
| `S002` | indentation that is not a whole number of levels |
| `S003` | indentation that jumps more than one level at once, or a body under a term line |
| `S025` | `=` with no term after it, `()`, or a binder with nothing to bind over |
| `S026` | a `(` in a term with no `)` on the line |
| `S027` | a `)` in a term with nothing open to close |
| `S028` | a word a term cannot contain, such as an operator or a stray comma |
| `S029` | `@Name` in a term without the brackets that make it a call |
| `S030` | a term calling a constant nothing in scope defines |
| `S031` | a call given the wrong number of arguments |
| `S032` | a definition head that is not a name and a bracketed list of names, or a blank line between a head and its body |
| `S033` | a definition body holding more than one term line |

`S004` through `S024`, and every `D` code, are retired and must not be reused. They belonged
to a formal layer of definitions, types and name resolution that this language does not have.
The term codes are new numbers for the same reason: an old diagnostic sitting in a cache or a
log must not come to mean something new.

## 6. Deliberate open points

These are decisions taken here that are cheap to reverse:

- `iden` is `[_A-Za-z0-9]+` as specified, which is ASCII only and admits `123` as a name.
  One regex in `tokens.ts` changes it back to `/[\p{L}\p{N}_]+/u`.
- A sigil takes one identifier, so there is no way to mark up a phrase: `@two words` is the
  constant `two` and then the word `words`. A bracketed form, `@{two words}`, would need
  brackets to be structural again.
- A body must start on the line directly below its owner, with no blank line between.
- Prose runs of two or more lines render as lists, so two consecutive sentences become two
  bullets unless a blank line separates them. This is the rule most likely to surprise.
- Ordered lists, tables, images, code and links have no syntax at all. `@` used to set code
  and now names a constant, so there is no way to write a word in the monospace face.
- A heading inside a list item is an item with nested content, not a heading, but a heading
  nested deeper inside that item's body is a heading again and does reach the table of
  contents.
- Nothing is a link, including a heading: the slug exists for the table of contents and for
  an external anchor, and there is no way to write a cross-reference in the language.
- A maths name KaTeX does not know falls back silently. Reporting it would mean a second
  error discipline, since it leaves a perfectly good tree.
- Reduction is normal order. Applicative order is a different `reduceOnce`, but it would not
  reach a normal form in every case where one exists.
- A derivation is driven by the wheel and by the arrow keys. There is nothing for touch,
  which has no wheel; a pair of step buttons would be the way to add it.
- Rewinding reaches back `MAX_KEPT` steps. Keeping the whole history instead would be
  unbounded memory; keeping none would cost the rewind entirely.
- A term can only be written on one line, since a term line ends with its line.
- A definition is descriptive, never axiomatic: a constant either has a term or is nothing a
  call can reach. There is no way to assert a constant exists without saying what it is.
- Definitions cannot recurse, and there is no fixed point operator, so general recursion has
  to be written out as a term. Allowing a definition to see itself would be one line in
  `parse.ts` and a non-terminating unfold with nothing to stop it.
- A constant is the name rule plus bold, so a one-letter constant is a bold italic letter
  rather than the upright `\mathbf` a vector usually gets. Weight alone keeps it one rule
  instead of two, and leaves the shape saying what the name looks like.
- Δ is attached per term block as the closure the term reaches. A page-wide table referenced
  by index would be smaller when many terms share many definitions, at the cost of a second
  thing to keep in step.
