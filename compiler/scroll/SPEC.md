# The scroll language

A notes-writing language that renders like Markdown and parses like Python, with an Extended
Calculus of Constructions in it — Lean-style explicit universe levels, cumulative on concrete
numerals (`Prop ≤ Type_0 ≤ Type_1 ≤ …`), impredicative into Prop, predicative elsewhere.
Every term in a note is typed and reduced when the note is built, so a page is static HTML and
a reader runs no JavaScript to read a derivation. There is no Markdown syntax: structure comes
from indentation and blank lines, and the only meaningful characters inside a line are five
sigils and the structural marks.

This document is the specification and the implementation map. The grammar below is the
normative one; it is the grammar from the design discussion with the holes closed, and each
deviation from the original sketch is marked `[fix]` with the reason.

## 1. Sigils

Five characters carry meaning in **prose and in definition heads**, and each needs an
identifier touching it. A term has no sigils at all (§2): what a name in a term means is
settled by what is in scope.

| Written | Is | Renders as |
| --- | --- | --- |
| `@name` | a constant | `<strong>name</strong>`; in maths, the name in bold |
| `$name` | an inductive type former | `<em>$name</em>` in raw; the bare name otherwise |
| `#name` | underline | `<u>name</u>` |
| `\name` | a variable | in prose, maths / `<code>` / raw with the `\` |
| `&name` | a highlight | in prose, a translucent red highlight |

`@name` is a constant wherever it appears in prose, where it is only the name of one. A dotted
member with no space (`@Nat.zero`) folds into one constant name (inside a term a plain
`Nat.zero` is read the same way, and `rec` may end it). `$name` names the type former
of an inductive declaration. Both are for prose only: a definition head and everything in a
term is written with plain names (§2), so nothing in a definition carries a sigil.
There is no emphasis character in the language. Prose follows the page's term view
(raw / code / maths): raw keeps every sigil visible with its formatting; `\name` is KaTeX in
maths, `<code>` in code, and literal in raw; `&name` is always a highlight over the name
(with the `&` kept in raw). `:` ends the name a definition gives. Escape a literal dollar as `\$`.

A sigil is only a sigil when an identifier touches it, so `# hash` and a lone `@` are plain
text.

Ten characters (and two digraphs) are structural rather than naming, because a term, its
types and its universe levels need them:

| Written | In a term or a type |
| --- | --- |
| `(` `)` | bracket part of either, and a binder's `(x: T)` |
| `,` | separates the items of a `<…>`, and the levels after an `_` |
| `=` | divides a definition's head from what it stands for |
| `:` | opens a type, on a param, a binder or a definition head |
| `->` | builds a function type or a Π, grouping to the right |
| `=>` | builds a function (a lambda), grouping to the right |
| `_` | touching a name or a `Type`/`Sort`, opens its universe levels (`id_u`, `Type_0`, `Max_u,v`) |
| `<` `>` | a call's params (`Prod<a, b>`), a head's params, and the operands of `max`/`imax` |
| `+` | postfix on a level (`u+1`); between two types, their sum (`Nat+Nat`) |
| `*` | between two types, their product (`Nat*Nat`); after a binder, a Σ (`(a: A)*B`) |
| `|` | between cases of a sum (`(a: A) => a | (b: B) => b`) |

Levels and params are two different things written two different ways. **Universe levels**
follow the name after an underscore with no space, `Max_u,v`, as a comma list of levels with
no spaces either; **term params** go in angle brackets, `Prod<a, b>`. In maths the first
is a subscript and the second is set between ⟨ and ⟩. A level a param's type mentions is not
written at all: a call reads it off the args (see *Levels read off the params*).

Universes are written as reserved words with explicit levels: `Prop`, `Type_ℓ`, and
`Sort_ℓ` (`Type`/`Sort` take exactly one level). Internally every sort is a Sort-level
(`Prop = 0`, `Type_ℓ = ℓ+1`); definitionally `Sort_0 ≡ Prop` and `Sort_n+1 ≡ Type_n`; a sort
whose level is certainly at least 1 prints as a `Type`, so `Type_max<u,v>` and not
`Sort_max<u+1,v+1>`. A lone `*` is the product of two types inside a term (§2) and ordinary
text in prose.

**Keywords.** The sorts `Prop`, `Type`, `Sort`; the built-in inductives `Unit`, `Void`,
`Prod`, `Sum`, `Sigma`, `True`, `False`; and `rec`, the recursor member every inductive has.
None of them can be defined, as a constant, a constructor, a member or a rename (`S041`). The
level operators `max` and `imax` are keywords only where a level is read, `Type_max<u,v>`, so
a declared name `max` is still a name. Wherever a keyword is *used as one* it is set in a face
of its own, and nowhere else: in the maths reading as upright sans-serif (`\mathsf`), in the
raw and code readings in a `.kw` span. A variable that happens to be called `max` is not set
that way, and neither is the word `Type` in prose.

An `_` is its own token and a name does not contain one: identifiers are letters and digits
only, so `PSetEquiv` is a name and `PSet_Equiv` is `PSet` with the level `Equiv`. They are
tokens everywhere, but only a term or a type gives them a meaning; in prose they print as
themselves, so `(brackets)`, a comma, a colon, an arrow `->` and a stray `=` all need no
escape. (A name after a sigil, `@a_1` or `\x_1`, does keep its underscores, since prose has no
levels for them to mean.)

Everything else is text: `**stars**`, backticks, `{`, `;`, `-`, `>` and `1.` are literal
characters with no interpretation. A `|` in a term separates cases of a sum (§2); in prose it
is ordinary text.

### How a name is set

One rule covers every variable in a term, every type name and every constant, and it depends
only on what the name looks like:

| The base is | Set as | Example |
| --- | --- | --- |
| one character | an italic variable | `l1` is *l*₁ |
| anything else | upright text | `lamb1` is lamb₁ |

Trailing digits are a subscript, set by the same rules (and in prose, so is everything after
the first underscore of a name written with a sigil). That is not only for looks: when
reduction renames a binder it counts up from the name it came from, so an `x` that had to
move out of the way becomes `x1` and still reads as the `x` it was. A renamed binder is a
legal name, so what is printed reads back.

There is a third rule and it applies **in prose only**: a `\name` whose base is a command
KaTeX knows is set as the symbol that command stands for, so `\lambda_1` is λ₁. Nothing
inside a term or a type is looked up that way, and that split is the point of the sigil. A
`\name` in prose is a request for a symbol. A name in a term is a name somebody declared or
bound, and it has to come back spelt as written — otherwise the constant `@succ` is a bold ≻,
which is nobody's idea of a successor.

A **face** is then laid over that rule without changing the shape. A constant is bold —
`\boldsymbol{}` over the first two cases, `\textbf{}` over the third — and a type name is
italic. So `@F` is the `F` a variable would be and `@Succ` is the `Succ` a long name would
be, only heavier, and the three sorts of name in a judgement tell themselves apart while each
still reads as the name it is. That is the same face `@name` carries in prose, which is the
point: a constant looks like a constant in a definition head, in a call and in a sentence
alike.

A single character is never looked up either way, deliberately: `\P` is a command in LaTeX,
but a variable called `P` is far more likely than a pilcrow. A `\name` in prose that KaTeX
has no command for falls back to `\text{}` rather than being reported — a note is written
before it is correct, and a stray word is not worth an error.

### Escapes

`\` followed by a character that cannot start an identifier is an escape producing that
character literally: `\@`, `\:`, `\#`, `\\`, `\(`, `\=`, and equally `\{` or `\-` for
characters that need no escaping at all.

This is unambiguous because `\` followed by a letter is always a prose variable, and it reads
the way LaTeX already does. A `\` at the end of a line has nothing to escape and is text. `\=` is the
one escape a paragraph is likely to need, since a line starting with a bare `=` is a term.

## 2. Grammar

```
prog      : section*

section   : NEWLINE (block NEWLINE)*                a blank line separates one from the next
block     : line | quote | heading | list | term | defn
line      : word+
quote     : INDENT section DEDENT
heading   : line NEWLINE quote
list      : (line | heading) (NEWLINE (line | heading))+

defn      : (iden ("_" levels)? ("<" params ">")? ":" term)?
              ("=" ("_" | term) (NEWLINE quote)? | NEWLINE quote)
                                                    a constant, an axiom, a constructor, a
                                                    member or an inductive; `=` on the head may
                                                    still own a body of prose or nested defs
term      : iden                                    what it means is settled by scope (below)
          | sort                                    a universe: Prop, Type_ℓ, or Sort_ℓ
          | "(" term ")"                            bracketing only
          | unit                                    `()`, the one value of `Unit_0`
          | tuple                                   `(a, b, c)`, a non-dependent pair
          | dpair                                   `(x: A, t)`, a dependent pair
          | term "*" term                           the product `A*B`, to the right
          | term "+" term                           the sum `A+B`, to the right, below `*`
          | binder "*" term                         the Σ `(a: A)*B`, `a` in scope for `B`
          | binder "->" term                        an arrow, or a Π when the binder is live
          | binder "=>" term                        a lambda
          | cases                                   `(a: A) => ta | (b: B) => tb | …`
          | injection                               `0<A,B> a`, `1<A,B,C> b`, …
          | term term                               application: a lambda, a constructor's
                                                    fields, a member's arguments, side by side
          | term member? ("_" levels)? union?       a constant, axiom, former, constructor or
                                                    member call: `id_1`, `Prod<a, b>`,
                                                    `x.add`, `x.rec<m, z, s>`, `Nat.rec<…>`
unit      : "(" ")" ("_" level)?                    level 0 unless one touches the bracket
tuple     : "(" term ("," term)+ ")"                two parts or more; `(a,)` is not one
dpair     : "(" iden ":" term "," term ")"          the name is in scope for the second term
cases     : binder "=>" term ("|" binder "=>" term)+
injection : number "<" term ("," term)+ ">" term    k-th injection into the sum of the types
binder    : term | "(" param ")"                    a bare term is a type with a dead binder

param     : iden ":" term                           the term is the type, the iden the name
params    : param ("," param)*                      a later type may use an earlier name
union     : "<" term ("," term)* ">"                the params of the callee
member    : "." (iden | number)                     no space before the dot; a number is a
                                                    part of a tuple, `x.0`, `x.1`, …

level     : number | level "+" number | "max" "<" levels ">" | "imax" "<" levels ">" | iden
levels    : level ("," level)*                      `max` and `imax` take exactly 2 levels
sort      : "Prop" | "Type" "_" level | "Sort" "_" level
                                                    Type/Sort: exactly 1 level; Prop takes none

const     : "@" iden member*                        prose only: `@Nat.zero` is one name
ind       : "$" iden                                prose only

iden      : [A-Za-z][A-Za-z0-9]*                    no underscore in a name; a lone "_" is not
                                                    one: it is what stands for a missing
                                                    definition, in "= _", and it opens levels
number    : [0-9]+                                  leading zeros ignored (`01` → 1)
underline : "#" iden
lambda    : "\" iden
quant     : "&" iden
escape    : "\" <char not matching [_A-Za-z]>
text      : <run of characters that is none of the above>
word      : iden | sort | number | const | ind | underline | lambda | quant | escape | text
```

A term has **two** ways to call something and no sigil. What a name means is settled by what
is in scope: a bound variable or head param first, then a definition, then the type former
of an inductive, then a constructor's short name. The compiler checks the levels and the
arguments against what that turned out to be.

- **A call** names something that was declared with levels or params, and gives them: the
universe levels it *declares* after an `_` touching the name, the term params in `<…>`
touching that, `id_1`, `twice<f, x>`, `Vec<Nat, n>`, `Prod<a, b>`. The levels a param's type
mentions are not written: they are read off the args (see *Levels read off the params*
below). Its parts are:
  - A **constant** or **axiom** takes exactly its declared levels and exactly its params
  (`S031` otherwise): `id_1<Nat, x>`. A name with params or levels and no `_`/`<…>` is
  `S029`; a name that is not in scope is `S030`; `<>` is `S034`.
  - A **type former** takes its declared levels and then whatever params and indices it is
  being applied to, so `Vec<Nat>` still waits for an index, and `Vec<Nat> n` and
  `Vec<Nat, n>` are one term. A family with levels has no bare form (`S031`).
  - A **constructor** takes the declared levels and the params of its *family* the same way,
  then its fields by application: `Vec.cons<Nat> a n xs`, `succ x`, `zero`. It is written in full
  (`Nat.succ x`) or by its short name (`succ x`) when nothing nearer has that name and
  exactly one family has a constructor of it; two that do is `S046`. A constructor of a
  family with no levels and no params is a term by its name alone, and a function like any
  other: `succ` is `Nat -> Nat`, `succ (succ zero)` is two. A constructor of a family with
  some has to be given them (`S029`).
  - A **member** `x.name_ℓ<params> rest…` has the receiver before the dot supply the levels
  and params of its family; the `_ℓ` and `<params>` after the name are only the member's
  *own*, and are left off when it has none. Its own levels are read off its own params the
  same way a constant's are. The remaining arguments follow by application.
  - The **recursor** `x.rec<motive, methods…>` is a member whose own params are the motive and
  one method per constructor. Its own level, the motive's, is read off the motive like any
  other level: the smallest sort the motive lands in. It is never written, and `x.rec_1<…>`
  is `S031`.
- **Application** is writing two terms side by side, `f x`, which groups to the left, so
`f x y` is `f` applied to `x` and then `y`, and an argument that is itself an application
or a binder is bracketed. A variable, a lambda, a partly called constant, a constructor, a
member, and the result of a call are all applied this way. The `_` and the `<` of a call
have to touch what they follow, so `f<x>` is a call and `f <x>` is `S028`, and an `_` or a
`<` straight after something that is not a name is `S028` too. A `(` is only a bracket,
so `succ(x)` and `succ (x)` are the same application.
- **A binder** is `(x: T) => body` for a lambda and `(x: T) -> B` for a Π, `x` being in scope
in the body and nowhere else. `T -> B` and `T => body` have no name, so there is nothing to
refer to: the first is an arrow and the second a lambda over a dead binder. A binder whose
type is a universe (`(X: Type_0) -> X -> X`) is a Π, because the name is live in the body.
`(x: T) -> B` is a Π whose body does not use `x` exactly when it is the arrow `T -> B`: the
two are one type. A binder's body is the rest of its term, running as far right as it can,
so `(x: Nat) => f x` is a lambda over an application, and `((x: Nat) => f) x` is how to
stop it.

How many levels a call writes is read off the callee's declaration: `id_1,2 Nat` is `S031`
because `id` declares one, and a comma after the levels belongs to whatever list the call is
in (`twice<id_1, x>`). Where no declaration is in scope the list simply goes on while what
follows a comma could be a level.

A definition's **head** reads `name_levels<params>: type`. The declared levels follow the name
after an `_`, as names with no spaces; the `<…>` holds the params, each a name, a colon and a type,
in scope for the params after it and for the type and the term. With neither, both are left
off. The type is the type of the *body*, rather than of the constant seen as a function, so
`twice<f: Nat -> Nat, x: Nat>: Nat` is called with two arguments and has type `Nat`. A head
is a definition only if it ends in `= rhs`, or has a body below it; `name: type` on a line of
its own is a sentence. Once a line has that shape any problem in it is an error, except that a
head with no `=` whose type means nothing in scope is read as prose again, since a heading
may well have a colon in it.

**Levels read off the params.** A universe level a head uses is either *declared* after the
name, or *mentioned by a param's type*, and then it is left out of the head and read off the
args of a call: `Prod<a: Type_u, b: Type_v>: Type_max<u,v>` declares nothing, and `Prod<Nat, True>`
is at `u = 0, v = 0`. A level that only the type after the colon uses has no param to be read
from, so it is declared (`Unit_u: Type_u`, `PSet_u: Type_u+1`), and a head that uses one it
neither declares nor has in its params is `S032`. A level in the params only inside a `max` or
`imax` cannot be read off (more than one pair has the same `max`), so it is declared too
(`S032`). Declaring a level the params also mention is allowed, and then every call writes it.

At a call, each param's type is matched against the type its arg has: `Type_u` against an
arg of type `Type_n+1` gives `u ≥ n`, and a constant gives the levels it was written at. A level
is the **smallest** that every arg needs, since a universe is cumulative and a larger one
would fit too. An arg that is ill-typed says nothing, its level is left at 0, and the checker
reports the arg as a fault there. A call that leaves out a param a level is read from is `S031`.
Printers leave the read levels out, so what is shown reads back as the same term.

Without a param to read a level from there is no inference, and a former has no bare form
when it has any level at all (`Vec<Nat, n>`, never bare `Vec`). `Prop`, `Type` and `Sort` are
reserved and cannot be defined, and neither can `rec`, `Unit`, `Void` or `Prod` (`S041`).

**What a definition is** depends on what is written after its head:

- `= _` makes an **axiom**: a declared type, no body, never unfolding.
- `= term` makes a **constant**: the type, the params of its head, and the term.
- A **body** instead of an `=` holds prose and at most one *term line*, `= term` or `= _`,
which is the right-hand side. That is the way to give a constant or an axiom words of its
own, and it is the only kind of body a constant has. Two term lines are `S033`, and any
definition in a constant's body is `S032`.
- A body of an **inductive** holds definitions, each a line with its own `= rhs` or with a
body of its own, in which case that body is prose and exactly one term line, as for a
constant. Nothing nests deeper than that. An inductive is a head whose type ends in a sort
and whose body holds at least one such definition. Those with `= _` are its
**constructors**; those with a term are its **members**.

**Constructors** share the universe levels and params of the inductive: they declare none of
their own, which is `S032` to break, and a constructor's type is written in the scope of the
inductive's levels and params. Its page head is its own name and type (`pair: a -> b -> Prod<a, b>`), not `Prod.pair`.

A **member** is a constant `Name.member` whose type must take the family as its first param,
as `add: Nat -> Nat -> Nat` does, which is what a member call supplies. It inherits the
family's levels and params, and may declare more of its own on its head, `keep_v<A: Type_v>: Nat -> A -> A`: the own levels come after the family's (a clash is `S039`), and the own params
before the receiver. Its body is read after the constructors above it, with the former, the
constructors and the recursor `Name.rec` in scope, so it can use all of them, and a later
member can call an earlier one. Constructors and members are written by their short names
inside the body and by `Name.ctor` outside it, and a member is never named as a constant at
all (`S045`).

A **member call** `x.name_ℓ<own> rest…` supplies the receiver: with `x` of a type whose family
is `T`, it is `T.name<own…, x>` applied to `rest`, the arguments left in the member's written
type after the family. The family's levels and params come from the type of `x`, so they are
never written. A member with params of its own takes them in the `<…>`, so `x.keep_0<Nat> y`
is `T.keep<Nat, x>` at level `0` applied to `y`, the receiver always going last in the stored
constant. A member with own params and none given is `S029`, and one without any that is
given a `<…>` is `S031`. A constructor is a member call too, with the receiver as its first
field, so `n.succ` is `Nat.succ n`. The type of `x` is read off what was written, never
inferred: a variable is what its binder or param said, a call is its declared type, and an
application has its codomain. So calls chain (`(a.add b).add c`), and a receiver with no such
type, or a family with no such member, is `S045`. The dot must touch both its sides. A `.name`
after a name that is not a variable is first tried as a longer constant name, which is why
`Nat.succ x` is the constructor and `n.succ` is a member call on `n`.

The **recursor** is the member `rec`, which is reserved. Its signature takes the inductive's params and
indices, then the major premise, then the motive and the methods, so that it is called as
`x.rec<motive, methods…>`, the params and indices being read off the type of `x`. A family
that is not only in Prop has a motive level beyond the family's, and the motive says it: a
motive returning `Nat` is at `1`, one returning `Prop` at `0`. The `<…>` holds exactly the
motive and one method per constructor (`S031` otherwise), and no level is written. Underneath it is the constant `Nat.rec` with every param
written out, which is not a name a term can use. `rec` is reserved, so `S041` rejects
anything called that. The old spelling `x._rec` is `S045`, with a hint for the new one.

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

A `term` line takes no part in any of that. It is not a `line`, so it cannot be an item of a
`list`, which means it ends whichever run it lands in; and it has no `quote` after it, so
anything indented below it is `S003`. A term ends with its line. A line that opens with `=` is
one; it has no params, so everything in it is closed except for what a constant's own head
gave it, when it is the term line of that constant's body.

Nor does a `defn`. There is no blank line between a head and its body — a definition is the
two together — so a blank line there is `S032`, rather than quietly making the head a
paragraph and the body a quote.

### Telling a type from a term

A type and a term are the same grammar, so nothing needs to tell them apart in a call: `f x`
and `f Nat` are both applications. A name is a **type name** when something declared it one —
some `Name: Type_0` did, or a binder standing over it opened it (`(X: Type_0) => …`, or a
`X: Type_0` among the head's params) — and checking, not parsing, is what turns a term away
from a type's place and the reverse (`S038`).

### Telling a definition or a term from a sentence

`Note: 2 + 2 = 4` is a sentence, `= (x: Nat) => x` is a term, and `two: Nat = succ (succ zero)` is a
definition. They are told apart by shape:

- A **definition head** is an identifier, its `<…>` if it has one, a colon, and a type. A
sentence has a colon too, but what follows it is words, not a type that anything in scope
declares. With an `=` after it, the line is a definition and everything in it is read
strictly: a type that does not parse or names nothing declared (`S034`, `S035`), a duplicate
name (`S039`) or a head `<…>` that is wrong (`S032`) is an error. With no `=`, it is a
definition only when it owns a body and its type is one in scope; otherwise it is a sentence.
- A **term** is a line that opens with `=`. `a = b` is prose.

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

### 3a. The delta context

A definition puts its constant in **Δ**, the constants a term can see. Scope is lexical and
deliberately plain:

- A definition is visible to everything after it in the scope it was written in, and to
everything nested inside that.
- It is not visible before itself. A definition's body is parsed in the scope its head stands
in, *without* the constant, which is what rules recursion out.
- What a body defines stays in that body. Entering a body copies Δ.

There is one kind of definition, `name_levels<params>: type = rhs` (or the same head with a
body in place of the `=`), and what is written decides what it is:

| Definition | Body | Is | Δ holds |
| --- | --- | --- | --- |
| `G: Type_0 = _` | none | a **type** axiom | the name, as a type |
| `zero: Nat = _` | none | an **axiom** | a declared type, no params, no body |
| `two: Nat = succ (succ zero)` | none | a **constant** | the type, the params of its head, and the term |
| `Three: Nat` | prose and one `= term` or `= _` | a **constant** or axiom, with words | as above |
| `id_u<X: Sort_u, x: X>: X = x` | none | **universe-polymorphic** | level params, type scheme, params, body |
| `Vec<A: Type_u>: Nat -> Type_u` | `nil: … = _`, `cons: … = _` | an **inductive family** | the former under `$Vec`, each ctor under `Vec.nil`, …, the recursor under `Vec.rec` |
| `add: Nat -> Nat -> Nat = …` in an inductive | none | a **member** | `Nat.add`, with the family's params and its own |

The keywords (§1) are reserved: a head that tries to define one is `S041`.

A constant's params are the ones in the `<…>` of its head, and the type after the colon is the
type of the *body* rather than of the constant seen as a function. So `twice<f: Nat -> Nat, x: Nat>: Nat = f (f x)` is called as `twice<g, y>` and has type `Nat`. A body is for explaining the
constant, and its one term line is read under the head's params; two term lines are `S033`.

An **axiom is nullary**. It has no params, so it is written as its name alone and its arrows
are what apply it: `f: Nat -> Nat = _` is applied as `f x`, side by side, like any function. It
never unfolds, which is the point of declaring one. A constructor is an axiom too, one
whose fields are applied beside it (`succ x`), and which is named alone when its family has no
levels or params.

An **inductive** `I_levels<params>: indices -> sort` puts four kinds of constant into Δ,
none of them special to the typing rules:

| Δ key | Is | Type | Written |
| --- | --- | --- | --- |
| `$I` | the **type former**, an axiom with the family's levels | `Π params. Π indices. sort` | `I_ℓ…<params, indices>` |
| `I.c` | each **constructor**, an axiom with the family's levels | `Π params. ctorType` | `I.c_ℓ…<params> fields…` |
| `I.rec` | the **recursor**, params and no body | see below | `x.rec<motive, methods…>` |
| `I.m` | each **member**, a constant with the family's levels | see §2 | `x.m_ℓ<own params> args…` |

A former is a `const` node like any other (`Vec<A, n>` is `$Vec` at `u` applied to `A` and
then `n`), so conversion, substitution, reduction and `reachable` treat it as they treat any
constant. A family is written by its bare name, `Nat`, wherever no binder, param or
definition nearer is called that; the name resolves to the `$Nat` node and prints back as
`Nat`. A family with level params cannot be written without the params its levels are read from (`S031`): `Vec<A, n>`.
`Nat.rec` is a member, so it is never named as a constant (`S045`).

The type after the colon is the **indices** as a Π telescope, then the sort the family lands
in, and the params are in the head's `<…>`: `Vec<A: Type_u>: Nat -> Type_u` has one
parameter and one index. Parameters are fixed across the whole family; indices vary from
constructor to constructor. A constructor line is written in the scope of the parameters, and
its type is stored with them Π-prefixed, which is why `List.nil<Nat>` takes `A` as its first
param:

```
Vec<A: Type_u>: Nat -> Type_u
  nil: Vec<A, zero> = _
  cons: A -> (n: Nat) -> Vec<A, n> -> Vec<A, succ n> = _
```

The **recursor** takes, in order: the parameters, the indices, the major premise, the motive
`m`, and one method per constructor. For `Vec` it is the constant `Vec.rec_u,v<A, i, x, m, h_nil, h_cons>`, which is written `x.rec<m, h_nil, h_cons>` on a receiver `x` whose type supplies the
level `u`, the params and the indices (the constant itself keeps every level, the read ones
included):

```
x      : Vec<A, i>                                          the major, after A and i
m      : (i: Nat) -> Vec<A, i> -> Sort_v                    the indices, then the major's type
h_nil  : m Nat.zero Vec.nil_u<A>
h_cons : (a: A) -> (n: Nat) -> (a1: Vec<A, n>) -> m n a1 -> m (Nat.succ n) (Vec.cons<A> a n a1)
                                                              and the result is m i x
```

A method takes the constructor's fields in order, with the **inductive hypothesis** for a
recursive field straight after it, at that field's own indices; it concludes the motive at the
constructor's result indices and the constructor applied to the params and the fields. Every
name the recursor invents — the motive, the major premise, the methods, the hypotheses, a
field written as a bare `->`, an index written without a binder — is picked fresh against
every name the declaration wrote, by suffixing a number (`m`, `m1`, …), so a param called `m` or a
field called `x` is never captured. A bare-arrow field is named `a`, an unnamed index `i`.

Reduction includes **ι**: a recursor call whose major premise is `I.cj_ℓ…<params> fields`
at the family's levels contracts to the j-th method applied to each field, followed for each
recursive field `f` by `I.rec<params, f's indices, f, m, methods>` (at the levels it had) — the recursor again,
at the same levels and with the same params, motive and methods, with the actual params and
earlier fields put into `f`'s index terms **all at once**. Under conversion the major premise
is weakened first, so one that only becomes a constructor after unfolding still reduces.

Three things are checked when an inductive is declared, each with its own code:

- `S042` — every constructor's type ends in `I_levels<params, indices>`, the
params being exactly the family's parameter variables in order. Only the indices may vary.
- `S043` — the family occurs in a field only as the whole of a **direct recursive field**,
of type exactly `I_levels<params, indices>`, or a function into one (`a -> I_levels<…>`). A family
under an arrow's domain (negative), nested inside another type (`List<R>`), or in an index, is
refused; nothing is quietly treated as non-recursive.
- `S044` — no field lives in a universe above the family's: the Sort-level of each field
type, under the params and the earlier fields, must be provably `≤` the family's. That is
what refuses `U: Type_0` with `mk: Type_0 -> U = _`, which would be `Type : Type` again.
Into exactly Prop the check is skipped, Prop being impredicative; into `Sort_u`, which may or
may not be Prop, it is made.

**Universe levels are compared in a canonical form.** `+n` is pushed into a `max`, whose
operands are flattened, deduplicated, sorted, and dropped when another operand is above them;
`imax<a, b>` is `0` when `b` is `0`, is `b` when `a` is `0`, is `max<a, b>` when `b` is
provably non-zero, and is `a` when both are equal. So `max<u, v> + 1` equals
`max<u + 1, v + 1>`, `max<u, v>` equals `max<v, u>`, and a field in `Type_u` fits a family in
`Type_max<u,v>`. A `+n` is not pushed into `imax`, which is only sound once its second
argument is non-zero.

**Elimination from Prop.** A family whose Sort-level is not provably non-zero — `Prop`, or a
`Sort_u` that might be — eliminates **only into Prop** (its motive returns `Prop`, and its
recursor takes no motive level), unless it is a **subsingleton**, which is when it has no
constructor, or exactly one whose every field is a proof (its type is a proposition) or is
determined by the indices the constructor builds. A subsingleton eliminates into any `Sort_v`,
as `Eq<A, a, i>` does, `x.rec<…>` on a proof of `True`, `False` or `Eq` included. A family
provably in `Type` (`Type_u`, `Sort_u+1`, `max<u, 1>`) gets the extra motive level `v` and
eliminates into any `Sort_v`. Asking a Prop family for something in `Type` is a type
error in the motive argument, since `Type_0` is not `≤ Prop`. This is the conservative half of
Lean's rule; what is left out is listed in §6.

```
Eq_u<A: Sort_u, a: A>: A -> Prop
  refl: Eq_u<A, a, a> = _
```

A **type** axiom (`Nat: Type_0 = _`) is still a way a base type comes to exist; the same
head with constructors in its body is an inductive, and one with only members is an inductive
with no constructors. A type name nothing declares is `S035`, which is also what keeps prose
and definitions apart (§2). Declaring a type and then using it as a term, or the reverse, is
`S038`.

### Built in: `Unit`, `Void`, `Prod`, `Sum`, `Sigma`, `True` and `False`

Every document starts with these inductives, written in the language itself (`prelude.ts`) and
read once. Their names are keywords (§1), they are in scope everywhere, and most constructors
are written in full. The short names that a term does keep are `inl`, `inr`, `true` and
`absurd`:

```
Unit_u: Sort_u                                      Unit.unit; written `()`
Void_u: Sort_u                                      none; member Void.absurd
Prod<a: Type_u, b: Type_v>: Type_max<u,v>           Prod.pair; projs Prod.fst, Prod.snd
Sum<a: Type_u, b: Type_v>: Type_max<u,v>            Sum.inl / Sum.inr (short: inl, inr)
Sigma<a: Type_u, b: a -> Type_v>: Type_max<u,v>     Sigma.sigma; projs Sigma.fst, Sigma.snd
True: Prop = Unit_0                                 true = ()
False: Prop = Void_0                                inherits absurd from Void
```

A term has syntax for each, and a printer writes it back the same way. `Unit`, `Prod` and
`Sigma` are structure-like (§3b): projections come from the constructor's named binders, and
conversion has structure η / unit η.

**Unit and Prod.**

- `()` is `Unit.unit`, at level `0` unless a level touches the bracket: `()_1` is the unit of
  `Unit_1`. A `Unit_0` is a proposition, and `Unit` eliminates into any sort, being a
  subsingleton (§3). Unit-like η makes any two elements of `Unit` definitionally equal.
- `A*B` is `Prod<A, B>`, at the smallest levels its types fit. It groups to the right,
  `A*B*C` is `A*(B*C)`, and binds tighter than `+` and `->`, looser than an application. A side
  that is not a type is `S028`.
- `(a, b)` is `Prod.pair<A, B> a b`, where `A` and `B` are the types the two parts are written
  with. `(a, b, c)` is `(a, (b, c))`, and every pair along the right of one prints as one
  tuple. A tuple has two parts or more: `(a)` is brackets, and `(a,)` or `(,)` is empty
  (`S025`).
- `x.0`, `x.1`, … are the parts of a tuple along the right-hand product spine: with `n` parts,
  `x.k` is `fst` after `k` steps of `snd`, except the last, which is `snd` taken `n-1` times.
  `x.fst` and `x.snd` stay the two halves of a single `Prod`. A number past the last part, or
  after something that is not a product, is `S045`.

**Sum.**

- `A+B` is `Sum<A, B>`, grouped to the right below `*`: `A+B+C` is `A+(B+C)`, and `A*B+C` is
  `(A*B)+C`.
- `inl<A, B> a` and `inr<A, B> b` are the two constructors (also `Sum.inl` / `Sum.inr`).
- `k<A0, …, An> a` is the k-th injection into `A0+…+An`, nested to the right: `0` is `inl`, and
  `k > 0` is `inr` of the `(k-1)`-th injection into the tail. So `1<Nat, B, Nat> x` is
  `inr<Nat, B+Nat> (inl<B, Nat> x)`. Fewer than two summands, or an index past the last, is
  `S031`.
- `(a: A) => ta | (b: B) => tb | …` is a case distinction: each body has the same type `T`, and
  the whole term has type `A+B+… -> T`. It desugars to nested `Sum.rec` calls. A case that is
  not a binder, or bodies that disagree on `T`, is `S028`.

**Sigma.**

- `(a: A)*B` is `Sigma<A, (a: A) => B>`, with `a` in scope for `B`. A bare `A*B` (no binder) is
  still `Prod`.
- `(x: A, t)` is `Sigma.sigma<A, (x: A) => typeof(t)> x t`, with `x` in scope for `t`. The first
  component is the variable `x` from the enclosing scope (re-bound for typing `t`). There is
  no tuple sugar for Σ: `(a, b)` is always `Prod`.
- `p.fst` and `p.snd` are the generated projections; `snd`'s type depends on `fst`. Prefer
  `A*B` (Prod) when the second component does not depend on the first — And and similar
  derived types then share Prod's η.

**True, False and absurd.**

- `true` is `True.true`, which unfolds to `()`.
- `absurd` is `Void.absurd<a: Sort_v>: Void_u -> a`, so it works at every level of `Void`.
  `False` is derived from `Void_0` and re-exports it, so `x.absurd<Nat>` works on a `False` too.

A derived type of a built-in is the same as of any family, `And<a: Prop, b: Prop>: Type_0 = a*b`.

A **derived type** is a sort-typed head whose term is an index-free family applied to exactly
its own params: `Subtype<a: Type_u, b: a -> Prop>: Type_u = (x: a)*b x`, or the same written
as a body. It is a type former of its own, taking the family's params, and it is elaborated as
an inductive over the family's constructors, retargeted to its own former. Its former and each
constructor unfold to the family's, so the two agree everywhere, and its members are the
family's, re-exported under its name. Its recursor `T.rec` is elaborated from the same
constructors, so it eliminates exactly as the family's does; it is a constant of its own, not a
call through to the family's `rec`. A body may also define new members (`name: T -> R = …`),
not only renames.

Its constructors are named by their short names, which is what `Subtype.sigma` or `Q.mk` is. A
line in the body `name = Family.ctor<params>` renames that one constructor to `name`, and the
automatic name is then not in scope. The constructor has to be written as the family's, applied
to the head's own params, and renaming anything that is not a constructor of the family is `S032`. The test is the term
alone, so `Foo: Type_0 = Nat` is a derived type too, with `Nat`'s constructors and no `Foo` of
its own to be a definition of.

A definition whose term does **not** have the type its head declared is a different thing. It
enters Δ, because taking it out would report a call to it as a name nobody wrote, which is not
what went wrong — but it is **marked faulty** and nothing may be built on it. A call to one has
no type (§3b) and it never unfolds (§4), so a definition is checked *before* its name is in
scope and one bad definition cannot be quietly spent in every term that calls it.

A call is checked only in a `termline`: a name not in Δ is `S030` and a wrong argument count
is `S031`. Prose is never checked, because prose only ever mentions a name.

### 3b. Typing

Nothing is inferred. Every binder, every free variable and every constant carries a written
type, which is why a definition gives each of its params a type — those params are
the initial Γ of its term line, and a free variable not among them is `S037`.

The system is an **Extended Calculus of Constructions** with Lean-style explicit universe
levels. One grammar is read at every level — a type is a term — and sorts are stored as
Sort-levels (`Prop = 0`, `Type_ℓ = ℓ+1`). Universes are cumulative on concrete numerals:

```
Prop ≤ Type_0 ≤ Type_1 ≤ Type_2 ≤ …
```

with `(sort)`: `Sort ℓ : Sort (ℓ+1)`. Pi-types live at `Sort(imax u v)` where `u`/`v` are the
Sort-levels of domain and codomain — **impredicative into Prop** (`imax(_, 0) → 0`) and
**predicative** elsewhere (`imax` becomes `max` when the codomain level is a positive numeral).
Level expressions are normalized before ≃/≤: fold numerals in `+`/`max`; simplify `imax` when
its second argument is a numeral. With level parameters, `≤` is decided structurally and
conservatively — true only when it holds for every assignment: equal levels; `0 ≤ ℓ`;
numerals by value; `a ≤ x+b` when `a ≤ b`; `x+a ≤ x+b` when `a ≤ b`; `ℓ ≤ max(a, b)` when `ℓ`
is below either side; `max(a, b) ≤ c` (and `imax(a, b) ≤ c`) when both sides are;
`ℓ ≤ imax(a, b)` when `ℓ ≤ b`.

```
(sort)   Γ ⊢ Sort ℓ : Sort (ℓ+1)
(var)    Γ ⊢ x : σ                                      if x:σ ∈ Γ
(appl)   Γ ⊢ M : &x:σ.τ   Γ ⊢ N : σ    ⟹    Γ ⊢ M N : τ[x := N]
(abst)   Γ, x:σ ⊢ M : τ               ⟹    Γ ⊢ λx:σ.M : &x:σ.τ
(form)   Γ ⊢ σ : Sort u   Γ, x:σ ⊢ τ : Sort v ⟹  Γ ⊢ &x:σ.τ : Sort (imax u v)
(conv)   Γ ⊢ M : σ    σ ≃ τ           ⟹    Γ ⊢ M : τ
(cumul)  Γ ⊢ M : σ    σ ≤ τ           ⟹    Γ ⊢ M : τ
(const)  Γ ⊢ a₁ : σ₁[ℓ…] …            ⟹    Γ ⊢ F_ℓ…<a₁…aₙ> : τ[ℓ…][a…]
                                             levels must match F's level arity; then substitute
```

Conversion is the triple **(weak)**, **(form)**, **(conv)** in `term.ts`. Both sides are
reduced to weak-head normal form; their outer constructors are matched; the pieces convert —
including the term indices of a dependent type, so `Vec<Nat, ((k: Nat) => k) zero>`
is `Vec<Nat, zero>`.
When unfolding delta, level arguments are substituted into the body scheme as well.
Cumulativity is separate: sorts rise along the hierarchy, and Pi-types compare with an
invariant domain and a cumulative codomain. Weakening is silent — Γ is a list the rules
append to. Self-application of a polymorphic identity needs Prop (impredicative); over
`Type_ℓ` the same Π lives one universe up.

**Structure η.** An inductive is *structure-like* when it has exactly one constructor, no
indices, and no recursive fields (`Unit`, `Prod`, `Sigma`, and the same shape under a derived
name). For those, elaboration records field projections named after the constructor's binders
(`Prod.fst`, `Sigma.snd`, …) and conversion adds two rules, a definitional form of the η that
is already provable by `rec`:

- **Structure η.** If one side is the lone constructor applied to fields `a₁…aₙ` and the other
  is any `t`, check `aᵢ ≡ t.i` for each recorded projection (after the two sides are known to
  share a type). So `(p.fst, p.snd) ≡ p` for `p : A*B`, and likewise for `Sigma`.
- **Unit-like η.** A structure with no fields makes any two elements definitionally equal:
  `() ≡ x` for `x : Unit`, and the same when conversion is told the shared type.

The rule is unavailable for sums, indexed families, and recursive types — η is not provable
there in general, and making it definitional would be unsound. Non-dependent products written
with `A*B` (and derived types such as `And = a*b`) inherit Prod's η; dependent pairs stay on
`Sigma` / `(a:A)*B` and get the same rule there.

Two types are equal up to α and β, so `ΠX.X→X` and `ΠY.Y→Y` are one type, and so are
`((X: Type_0) => X) Nat` and `Nat`. A type operator is an ordinary definition at kind
`Type_0 -> Type_0`; a type family is one at kind `Nat -> Type_0`, or an inductive family
like `Vec`. Applying a dependent function substitutes into the codomain: that is ordinary β,
and it is what makes `((n: Nat) => (x: Vec<Nat, n>) => x) zero` have type
`Vec<Nat, zero> -> Vec<Nat, zero>`.

Universe polymorphism is written with level parameters in the definition head, and a level that
a param's type mentions is read off the args: `id<X: Sort_u, x: X>: X = x`, called as
`id<Nat, zero>` (since `Nat : Type_0 = Sort_1`, so `u = 1`). A level that no param says is
declared, `id_u<…>`, and written at every call. A
param annotated `Type_0` (or `Prop`, or any universe) opens a type variable rather than typing
a term one, which is how a definition says what it is polymorphic in at the type level, and
such a param takes a type at every call. What is put in reaches the params after it and the
declared type as well, so `ap<X: Type_0, Y: Type_0, f: X -> Y, x: X>: Y` has type `B` at
`ap<Nat, B, g, n>`.

Γ is a list rather than a map, because (abst) appends to it and the order is what a reader
follows. A later entry shadows an earlier one of the same name, so it is searched from the
right. It holds type variables as well as term ones, written `X:Type_0`.

A type may stand **inside** a term, as what a `Π` is waiting for, but not be the whole of
one. A universe is its sort, a term line is for terms, and a line whose term comes out at a
universe is a type error rather than a term.

`check.ts` returns a **derivation tree** rather than a type, because the tree is the thing a
reader is shown. The last thing a descriptive definition has to get right is checked once the
tree is complete: the term it is defined by has to have the type its head declared.

The two ways to fail are not shown the same way. A term the rules get **stuck** on has no tree
— a node whose subterm has no type is not a derivation of anything — so the reader gets the
goal judgement and the reason under it. A term that derives a type its definition did not
**declare** keeps its tree, since there is nothing wrong with it except the last comparison.

A call to a constant whose own definition failed that comparison is stuck on the same footing
as a call to one that has no type at all. The rule has nothing to hand back, since what the
definition declared turned out not to be true of it.

`trace` writes a tree out as the column of lines §4 renders. The walk is leftmost-outermost,
so it reads in the order the term reads. A binder is met on the way down and contributes its
name to Γ; everything else is settled on the way back up, once its premises have types. A
**variable produces no line**: its type came from Γ, and Γ was stated already, so a line for
it would repeat something the reader has been told. Nor does a **type** standing in a term:
it is not a term and has no type, and the rule that reads it says what it did with it.

A type error **is not a compile error**. It leaves a perfectly good note, and a note is
written before it is correct, so the reason is written into the block and the page is
published. Everything else in §5 stops the compile; this does not.

It does, however, **spread**. A call to a faulty definition is a type error in turn, so a note
that builds on a bad definition says so at every term that does, rather than once at the
definition and then silently everywhere else. The page still publishes; it just stops
pretending the constant works.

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
| term | `<div class="derivation">` holding one `<div class="derivation-line">` per step, each a `.derivation-term` and a `.derivation-reason` |
| defn | `<div class="definition">` holding a `<p class="definition-head">` and, when there is one, a `<blockquote class="definition-body">` |
| inductive | `<div class="definition inductive">`: the head `I_ℓ…<params>: typing`, then the body, whose constructor and member lines render as defns |

In a term, a type former is set as a type — italic in maths. One without levels or params
prints as its bare name (`Nat`); a constant or a former called prints as `name_levels<params>`
in the raw reading, which is the grammar of §2 and so reads back. A constructor prints as
`Nat.succ x`, `Vec.nil_0<Nat>` and a member or a recursor on its receiver, `x.add y` and
`x.rec<m, z, s>`, a call's remaining arguments always side by side. The code reading is the
same, with a lambda applied as `f(x)` and a binder as `(Nat x) => { body }`. A page shows a
constructor or a member by its own name, `pair: a -> b -> Prod<a, b>`, in its head and
`pair_u,v<a, b> x y` in a term, while an error message keeps `Prod.pair`. A member call looks
through a definition to its family: with `And<a, b>: Type_0 = Prod_0,0<a, b>`, a term of
`And<a, b>` has the members of `Prod`. A member's shape (where its receiver sits among its
args) is recorded when it is declared, so a call prints as it was written; a member never
declared, as in a term built by hand, prints as the generic `Owner.name<…>`. In maths the
levels are a **subscript** and the params are set between ⟨ and ⟩: `{Vec}_{0}\left\langle Nat,\, n\right\rangle`, `{pair}_{u,\,v}\left\langle a,\, b\right\rangle x\,y`; an application,
a constructor's fields and a member's arguments are set as ordinary arguments (`succ\,x`,
`x.add\,y`, `f\,x`). A sort prints as `Type_{max<u,v>}` and a level operator as
`\mathsf{max}(a, b)`. Also, the special identifiers have a font of their own instead of a
subscript: `Nat.rec` is `Nat.rec` with `rec` in sans-serif. A name whose trailing digits are
a subscript (`x1`) is set as one, which is how a renamed binder reads as the name it came
from. An inductive also gets a status line under its head, which says it was accepted: its
constructors, whether it eliminates into any `Sort_v` or Prop only, its member count and the
type of `Name.rec`. A head that ends in a sort and has a body but no constructor, member or
term gets a warning that it is a plain constant. A definition's head is shown three
ways from the same data: `name_levels<x: T>: type` raw, `type name_levels<T x>` as code, and
`{name}_{levels}\left\langle x : T\right\rangle : type` in maths.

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
inside it. Each line is rendered as *inline* maths even though the block is display maths.
That is not an accident: `displayMode` wraps its output in a `.katex-display`, and both
themes give that a border, a background and padding, so a derivation would come out as a
stack of boxes rather than one box with lines in it. The box belongs to the block; the lines
are plain.

A derivation is **one column of lines**, each a pair:

| Column | Set | Carries |
| --- | --- | --- |
| term | flush left | the whole term, as it stands on that line |
| reason | flush right | a rule, and the one thing it derived |

They are a pair, not two lists. A line's term is the term **before** that line's reason is
applied, so a line reads across as "from this, apply that"; the next left is what applying it
produced. The subterm the reason concerns is marked on the left (a translucent red box in
maths/raw; red text on muted grey in code), so the eye can track which piece each rule is
about. A binder opened marks only the head `x:σ`, matching the `(var)` on the right. Settled
subterms write `(rule) σ` on the right — the term is already marked on the left — while
`(var)` keeps the full typing, because that *is* the claim.

That is the whole point of the shape. A judgement written out in full is `Γ ⊢ M : σ`, and in
a list of them Γ and `M` are written over and over for the sake of the `σ` on the end. Here Γ
is everything the lines above have added, `M` is the other column, and each line carries one
short new thing.

Three kinds of reason appear, and each of them moves the term along:

| Reason | Written | What it does to the term |
| --- | --- | --- |
| the opening context | `(var) x:σ, y:τ` | nothing; it is what the term line declared |
| a binder opened | `(var) x:σ` | the annotation leaves that binder on the next line |
| a subterm settled | `(rule) M : σ` | a redex contracts |

Typing a subterm and contracting it are **one event and one line**. The reason names the call
it settles; the next left is what that call became, so a contraction never appears without
the rule that licensed it.

A binder losing its annotation and Γ gaining an entry are the same event seen from the two
sides. A constant of no arguments is a name in every line, since a name takes no brackets.
A call with a body contracts when it is
settled, so by the last line the term is in **normal form** and there is no separate
reduction underneath.

Every term opens on its written form, with no focus. Free variables fill the right with the
context the params declared — the one line anywhere that writes Γ out; a closed term keeps
the right empty. The **last line has no term**, since its reason already carries the whole of
it.

Where the root is itself the call being settled, there is one more line. A reason is about the
subterm its rule was applied to, so the root's reason speaks of the term *before* it
contracted; reduction preserves the type, so the normal form is put under that type with **no
rule beside it**, reduction being none. Either way the column ends on what the term now is,
under the type it has.

A **constant met twice** is the variable case again. Its type was stated the first time, so
if it does not unfold either then its line would change neither column and is not written.

**Everything is worked out at compile time**, and nothing in the block moves afterwards.
That is what types bought. Reduction used to run in the browser a step at a time, driven by
the wheel, because an untyped term can unfold forever and the only safe thing to do with one
is let the reader ask for the next step. In λ→ every well-typed term reaches a normal form in
finitely many steps, so the whole thing can be printed, and the page needs no JavaScript for
it at all.

A term that does not type is not reduced. The block shows the goal alone and the reason under
it — and the note still publishes (§3b).

Reduction is beta, delta, **and ι**. A call whose definition is in Δ *and has a body* is a redex
on the same footing as an application of a lambda, so one leftmost-outermost order runs over
both and a constant unfolds before anything inside its own arguments is touched. An axiom has
no body and is inert, and so is a definition marked faulty (§3a), on exactly that footing:
nothing it would have put into the term can reach anywhere. A recursor call whose major
premise is a constructor contracts by **ι** to the matching method (with inductive hypotheses
for recursive arguments). Unfolding puts the arguments in for the params *all at once*; done
one after another, the second substitution could reach into what the first had put there.

A binder over a type is a redex like any other, and what it does with what it is given is
put it into the **annotations** of its body rather than into its variables: `(λX:Type.M) A`
steps to `M` with `A` written wherever `X` was. A binder that would catch a free name of `A`
moves aside first, counting up from its own name as a term binder does. A call can take
types and terms together, and both go in at once for the same reason — a call taking two
types can swap them.

Two bounds remain in `normalForm`, because strong normalisation says a well-typed term stops
and says nothing about how long it takes or how large it gets on the way:

- `maxNodes`, the size of a single term. One step can square a term.
- `maxSteps`, the number of steps. A reduction nobody wants to read in full is also one
nobody wants to typeset in full.

Hitting either leaves a `⋮` after the last line, so the term printed there is not mistaken
for a normal form. Neither is an error: the term is the author's, and a visible truncation is
the honest thing to show.

`katex` renders every line at compile time and is not shipped to the reader.

## 5. Component map

```mermaid
flowchart TD
  src["note.scroll"] --> lines["lines.ts<br/>physical lines, indent depth"]
  lines --> parse["parse.ts<br/>runs, bodies, blank lines"]
  parse --> tok["tokens.ts<br/>sigils, idens, escapes, text"]
  parse --> term["term.ts<br/>term grammar, substitution, beta"]
  parse --> type["type.ts<br/>the type grammar"]
  parse --> ast["ast.ts<br/>Document tree"]
  type --> term
  tok --> ast
  term --> ast
  ast --> rend["render.ts<br/>HTML + slugs"]
  rend --> check["check.ts<br/>the PTS rules, as a tree<br/>and as a column of lines"]
  rend --> red["term.ts<br/>normalForm, per subterm"]
  rend --> tex["tex.ts<br/>names, types, terms, judgements as TeX"]
  term --> check
  check --> tex
  rend --> idx["index.ts<br/>diagnostics, error box"]
```

Nothing here ships to the browser. A compiled note is HTML and the reader runs no JavaScript
to read a derivation.

| File | Role |
| --- | --- |
| `lines.ts` | Splits physical lines, counts leading spaces, flags tabs. The pre-lexer; indentation is validated by the parser, not here. |
| `prelude.ts` | The source of `Unit`, `Void`, `Prod`, `Sum`, `Sigma`, `True` and `False`, in the language itself. `parse.ts` reads it once, keeps the full names (plus the short names `inl`, `inr`, `true`, `absurd`), marks each `builtin`, and starts every document from that scope. |
| `tokens.ts` | The lexer. Scans one line into `const` (with every `.member` folded in), `ind`, `underline`, `lambda`, `all`, `iden`, `sort`, `number`, `under` (the `_` that opens levels), `text` (escapes included) and the structural marks, each with its line, its `[start, end)` offsets and the whitespace in front of it. It knows no structure, because a line has none. |
| `ast.ts` | Seven block kinds — `line`, `heading`, `quote`, `list`, `term`, `defn`, `inductive` — plus `ListItem`. Every prose node keeps the tokens it was written with and the lines it spans; a `term` node keeps a parsed `Term`, its params, the type expected of it and the Δ it can reach; a `defn` keeps its name, its declared type, its params and its body; an `inductive` keeps its params, typing, indices, sort, constructors and the recursor it put in Δ. |
| `term.ts` | ECC as one grammar: `Term`/`Type`, Sort-level `Level`, `normalizeLevel` / `levelEq` / `levelLeq` / `levelNeverZero` / `formSort` / `leq`, `substLevels`, `Delta` with `levels`, the parser (levels after an `_`, sorts, calls of constants, formers, constructors and members, `max`/`imax`, annotations accept term indices up to a kind's arity), `Call`/`callOf`, which every printer shares to split a call into its levels, its `<…>` and what is applied beside it, free variables, capture-avoiding substitution into every annotation, `reachable` (including structure projections for η), `size`, **(weak)** / **(form)** / **(conv)** for definitional equality (with structure η / unit η), cumulativity via `leq`, `reduceOnce` / `normalForm` for the derivation's strong reduction, and `Path` with `at`, `replaceAt`, `normaliseAt`. Also inductives: `elaborateInductive` (the constructor checks `S042`–`S044`, fresh names, the recursor telescope, the Prop restriction, and structure-like projection generation) and `iota`. |
| `check.ts` | The rules of §3b — including (form), (conv) and (cumul) — producing a `Deriv` tree; `trace`, which writes a tree out as the column of lines of §4; and the comparison of a descriptive definition's declared type against the one derived. A former, a constructor and a recursor are all checked by (const); nothing in it knows about inductives. |
| `tex.ts` | A name to TeX by the rules of §1 under a face, a type, a term with only the brackets that change the reading, written against a `Display` saying which binders and constants are settled, a judgement, and a line of a trace. `texOfSymbol` is the prose-only variant that may name a symbol. Also the KaTeX calls, which are the only place anything touches KaTeX. |
| `parse.ts` | Recursive descent on indentation, carrying Δ. `blocks(depth, scope)` reads runs until a line shallower than `depth` and returns; `run(depth, scope)` collects the lines of one run with their bodies and decides, from how many there are, whether they make a paragraph, a heading or a list. Validating indentation, refusing to consume the blank lines before a dedent, adding a definition to the scope only after its own body is parsed, and the strict/soft split of §2 are the subtle parts. It is also where a descriptive definition is type-checked, because what that decides is whether the name may be called at all, and where an inductive head is read (the params, the type before the name, a provisional `$I` for the constructor lines) and, from the shape of its body alone, whether a definition is one at all: it is tried as an inductive first and read again as a constant if no constructor turns up and handed to `elaborateInductive` with the checker as its `sortOf`. |
| `render.ts` | Tree to HTML: the seven block renderings, the three inline ones, slugs, and the heading list for the table of contents. A term block is checked and reduced here, which is the one place the renderer does more than translate — the derivation is what a term line *renders as*, and it is a pure function of it. |
| `errors.ts` | The codes below, and `ScrollError`. |
| `index.ts` | Orchestration, diagnostic conversion, the in-page error box. |
| `types.ts` | The `CompiledNote` contract. `extra` carries the compiler's name and the tree. `SCHEMA_VERSION` is 7. |

Nothing outside `compiler/scroll/` changes beyond `extra` in `compiler/index.ts` and the
version in `types.ts`. `compiler/project.ts`, `src/loaders/scrolls.ts` and the dev-reload
integration are written against the `CompiledNote` contract and are indifferent to how the
language works.

### Diagnostic codes

There is one error discipline at build time. Problems come from three places — indentation
anywhere, a term or a type that does not parse, and a term that parses but calls a constant
nothing defines — and nothing else can be wrong, because every character of prose is either a
sigil with a name touching it or plain text. A file with any of them leaves no tree to carry
on with, so the first one stops the compile and the page shows that error in place of the
note. A **type error is not one of them** (§3b); it is written into the block instead, and
the note is published.

| Code | Meaning |
| --- | --- |
| `S001` | a tab in indentation |
| `S002` | indentation that is not a whole number of levels |
| `S003` | indentation that jumps more than one level at once, or a body under a term line |
| `S025` | `=` with no term after it, a place with nothing in it (`(,)`, `(a,)`, `A*`), or a binder with nothing to bind over |
| `S026` | a `(` in a term with no `)` on the line |
| `S027` | a `)` in a term with nothing open to close |
| `S028` | a word a term cannot contain, such as an operator, a stray comma, an `_` or `<` that does not touch the name it follows, or a binder not followed by an arrow |
| `S029` | a name that takes params or levels, written in a term without the levels or `<…>` that make it a call; a constructor of a family with levels or params named without them; a member with params of its own called without them |
| `S030` | a term calling a constant nothing in scope defines |
| `S031` | a call given the wrong number of levels, params, or member params; a constructor given params that its family does not have; a call that leaves out a param a level is read from |
| `S032` | a definition head whose `<…>` is wrong, a definition in a constant's body or one that owns a body inside an inductive, a member that does not take its family first, or a blank line between a head and its body |
| `S033` | a definition body holding more than one term line |
| `S034` | a type that does not parse |
| `S035` | a type name nothing in scope declares |
| `S036` | retired: `*` is no longer a sort token |
| `S037` | a free variable in a term that nothing gives a type |
| `S038` | a type used as a term, or a term used as a type |
| `S039` | the same name given a type twice in one head, or a level that is declared twice (a member repeating one of its family's) |
| `S040` | a binder or a param with no type after it |
| `S041` | a definition, constructor, member or rename whose name is a keyword: `Prop`, `Type`, `Sort`, `Unit`, `Void`, `Prod`, `Sum`, `Sigma`, `True`, `False` or `rec` |
| `S042` | a constructor whose type does not end in its family at the family's own levels and parameters |
| `S043` | the family occurring in a constructor in a non-strictly-positive position, or nested in another type |
| `S044` | a constructor field living in a universe above its family's |
| `S045` | a member call on a receiver with no known type, or on a type with no such member; a member or the recursor named as a constant |
| `S046` | a constructor's short name that two families both have |

`S004` through `S024`, and every `D` code, are retired and must not be reused. They belonged
to a formal layer of definitions, types and name resolution that this language does not have.
The term codes are new numbers for the same reason: an old diagnostic sitting in a cache or a
log must not come to mean something new.

## 6. Deliberate open points

These are decisions taken here that are cheap to reverse:

- A derived type's recursor is elaborated again from the family's constructors rather than being
a call through to the family's `rec`. They reduce identically, but the two are separate
constants, so a derived type is not a literal alias of its family.
- Only index-free families derive. An indexed family's derived type stays an ordinary definition,
with no constructors of its own and no members, until indices are supported.
- `iden` is `[A-Za-z][A-Za-z0-9]*` and `number` is `[0-9]+`, ASCII only. Digits alone are
never a name. One regex in `tokens.ts` widens it to `/[\p{L}\p{N}_]+/u` if needed.
- A sigil takes one identifier, so there is no way to mark up a phrase: `@two words` is the
constant `two` and then the word `words`. A bracketed form, `@{two words}`, would need
braces to be structural again.
- A body must start on the line directly below its owner, with no blank line between.
- Prose runs of two or more lines render as lists, so two consecutive sentences become two
bullets unless a blank line separates them. This is the rule most likely to surprise.
- Ordered lists, tables, images and links have no syntax at all. `@` used to set code and
now names a constant, so `&name` in prose is a highlight rather than monospace, and `:`
used to be emphasis so there is no way to write a word in italics.
- A heading inside a list item is an item with nested content, not a heading, but a heading
nested deeper inside that item's body is a heading again and does reach the table of
contents.
- Nothing is a link, including a heading: the slug exists for the table of contents and for
an external anchor, and there is no way to write a cross-reference in the language.
- A maths name KaTeX does not know falls back silently. Reporting it would mean a second
error discipline, since it leaves a perfectly good tree.
- Only prose may name a symbol, so there is no way to have a constant set as `⊕`. The
alternative is a second sigil, or a convention inside the name, and neither is worth it
until somebody wants one.
- Brackets in a type are a `[fix]`: the sketch had no bracket form, which leaves a left-nested
arrow like `(Nat -> Nat) -> Nat` with no way to be written.
- Universes are open-ended Sort-levels with explicit syntax; there is no unspeakable universe
above them. An author who wants a higher universe writes `Type_1`, `Type_2`, … or `Sort_ℓ`.
(`$` is now the sigil of an inductive type former, which is a different thing.)
- A level is inferred only from the params of the call: the smallest that fits the args, and
never from the expected type, so a level the typing alone mentions is declared. Formers
follow the same rule, `Vec<Nat, n>`, never bare `Vec`: a family with levels is given the
params they are read from.
- A member's params come **before** its receiver in the stored constant (`Nat.keep<A, x>` for
`x.keep_v<A> …`), while its *written* type takes the family first (`keep: Nat -> A -> A`),
because a later param's type may depend on an earlier one and the receiver's name is only
made up from the type. In a call the member's own params come first, in the `<…>`, and then
the arguments left in its written type follow side by side; the `_` after a member's name is
its own declared levels, after the family's. The recursor's motive level is read off the motive.
- A constructor of a family with no levels and no params is a plain term, and a function
value as well (`succ` is `Nat -> Nat`). One with some has to be given them, since the
family's params are part of what makes its fields typeable.
- A constructor's short name works anywhere while one family has it, so adding a second
family with a `zero` turns `zero` into `S046` everywhere it was used unqualified.
- Level names in a call (`id_u` with a `u` nobody declared) are not checked against any
scope; only their count is.
- A name cannot contain an underscore, since `_` opens a list of levels. A sentence that
happens to say `x_1: …` is therefore left alone as prose, and a user-chosen name
such as `PSet_Equiv` has to be `PSetEquiv`; names renamed during reduction use digits
(`x1`) for the same reason.
- An application written `succ(x)` is accepted and means `succ x`: a `(` is only a bracket,
and there is no longer a call form that needs it to touch.
- A family applied with `<…>` and then side by side, `T_ℓ<…> a`, is the same term as `T_ℓ<…, a>`,
and that is the only place a call's arguments may be split.
- A head with no `=` whose type names nothing in scope renders as prose rather than an error,
which is the price of `Note:` being a sentence (§2). With an `=` it is always an error.
- A type error is written into the block rather than stopping the compile, so a note with
one still publishes. Promoting it to a diagnostic is a few lines in `render.ts` and a
different attitude to an unfinished note.
- Reduction is normal order. Applicative order is a different `reduceOnce`, but it would not
reach a normal form in every case where one exists.
- Every step of every reduction is printed. A long one makes a long block, and the only
guard is the `maxSteps` cut with a `⋮`. Folding the middle of a reduction away behind a
control would need JavaScript back, which is the thing types just bought out.
- A derivation is written out as a column of lines rather than a tree. The tree is still
what `check.ts` builds and `trace` is a few lines over it, so a tree rendering is a small
thing to add back for a term narrow enough to fit.
- Nothing names a line, so a reason cannot point back at the ones it rests on the way a
numbered derivation does. The leftmost order is what stands in for that, and it is enough
while the lines are read in order.
- A variable gets no line, which makes the derivation short but means a reader checking it
has to find the variable's type in Γ themselves rather than being shown it again.
- Each settled subterm is normalised where it stands, so a term both of whose halves reduce
shows them contracting one after the other rather than in one step. That follows the order
the typing walks in, not the order a reduction would.
- A stuck term shows no partial derivation, only its goal and the reason. Keeping the lines
derived before the failure would mean a `Deriv` whose type is missing, which is a second
shape for every consumer of the tree to handle.
- A term can only be written on one line, since a term line ends with its line.
- Definitions cannot recurse, and there is no fixed point operator. Recursion over data
arrives through inductive eliminators (`x.rec<…>`, …) and ι, not through a general fixpoint.
- The system is ECC with Lean-style universes, cumulativity, universe polymorphism, and
inductive families with parameters, indices, and strictly positive recursive fields
(direct or arrow-recursive / W-types). There are no tactics.
- A recursor call's derived type is the motive applied to the indices and the major premise,
`m i x` with `m` substituted, and the derivation shows it as that redex rather than reducing
it, the same as any other dependent application.
- **Planned: inductives beyond the current reach.** Still to come:
  - nested inductives (`List(Tree)` as a field type) and mutual inductives, both of which
  `S043` refuses today.
- Structure-like inductives (one constructor, no indices, no recursive fields) generate
  named field projections and enjoy structure η / unit η in conversion (§3b).

  Elimination from Prop is restricted to subsingletons because Prop is impredicative and meant
  to be proof-irrelevant: if a proof of `A ∨ B` could be inspected to produce a `Nat`, or a
  `Type`, then which proof you held would be observable, which rules out erasing proofs and,
  combined with impredicativity, is known to be inconsistent (Coquand's paradox for large
  elimination of impredicative sums). A subsingleton is safe because there is at most one way
  its proof could have been built, so inspecting it reveals nothing. `Or` has two constructors,
  so it is not one, and its recursor returns only a proof. This is Lean's rule for Prop
  families, as implemented in `elaborateInductive`.
- A `&` whose body never uses what it binds is printed as an arrow. The binder is still in
the node (as `_`), so α-equality and conversion treat `Nat -> B` and `&x : Nat B` as one.
- A constant is the name rule plus weight, so a one-letter constant is a bold italic letter
rather than the upright `\mathbf` a vector usually gets. A face alone keeps it one rule
instead of two, and leaves the shape saying what the name looks like.
- Δ is attached per term block as the closure the term reaches. A page-wide table referenced
by index would be smaller when many terms share many definitions, at the cost of a second
thing to keep in step.
