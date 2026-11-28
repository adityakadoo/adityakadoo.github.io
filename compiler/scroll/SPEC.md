# The scroll language

A notes-writing language that renders like Markdown and parses like Python, with an Extended
Calculus of Constructions in it — Lean-style explicit universe levels, cumulative on concrete
numerals (`Prop ≤ Type<0> ≤ Type<1> ≤ …`), impredicative into Prop, predicative elsewhere.
Every term in a note is typed and reduced when the note is built, so a page is static HTML and
a reader runs no JavaScript to read a derivation. There is no Markdown syntax: structure comes
from indentation and blank lines, and the only meaningful characters inside a line are five
sigils and the structural marks.

This document is the specification and the implementation map. The grammar below is the
normative one; it is the grammar from the design discussion with the holes closed, and each
deviation from the original sketch is marked `[fix]` with the reason.

## 1. Sigils

Five characters carry meaning inside a line, and each needs an identifier touching it:

| Written | Is | Renders as |
| --- | --- | --- |
| `@name` | a constant | `<strong>name</strong>`; in maths, the name in bold |
| `$name` | an inductive type former | `<em>$name</em>` in raw; the bare name otherwise. In a term, `$Vec<u>(A, n)` |
| `#name` | underline | `<u>name</u>` |
| `\name` | a lambda | a binder in a term; in prose, maths / `<code>` / raw with the `\` |
| `&name` | a quantifier | a binder in a type; in prose, a translucent red highlight |

`@name` is a constant wherever it appears. In a term it is called, so it carries the brackets
of its arguments; in prose it is only the name of one. A dotted member with no space
(`@Nat.zero`) folds into one constant name. `$name` names the type former of an inductive
declaration; a family with no universe levels may also be written bare, `name`, wherever
nothing nearer is called that (§3a).
There is no emphasis character in the language. Prose follows the page's term view
(raw / code / maths): raw keeps every sigil visible with its formatting; `\name` is KaTeX in
maths, `<code>` in code, and literal in raw; `&name` is always a highlight over the name
(with the `&` kept in raw). `:` is needed for types. Escape a literal dollar as `\$`.

A sigil is only a sigil when an identifier touches it, so `# hash` and a lone `@` are plain
text.

Nine characters (and one digraph) are structural rather than naming, because a term, its
types and its universe levels need them:

| Written | In a term or a type |
| --- | --- |
| `(` `)` | bracket part of either |
| `,` | separates the arguments of a call, the params of a term line, and levels |
| `=` | divides a term line from the params in front of it |
| `:` | opens a type, on a param, a binder or a definition head |
| `->` | builds a function type, grouping to the right |
| `<` `>` | universe level brackets (`Type<0>`, `@id<u>()`, `max<a,b>`) |
| `+` | postfix on a level (`u+1`) |

Universes are written as reserved words with explicit levels: `Prop`, `Type<ℓ>`, and
`Sort<ℓ>` (`Type`/`Sort` take exactly one level). Internally every sort is a Sort-level
(`Prop = 0`, `Type<ℓ> = ℓ+1`); definitionally `Sort<0> ≡ Prop` and `Sort<n+1> ≡ Type<n>`.
A lone `*` is ordinary text. `max`/`imax` are ordinary identifiers that act as level
operators only in level position.

They are tokens everywhere, but only a term or a type gives them a meaning; in prose they
print as themselves, so `(brackets)`, a comma, a colon, an arrow `->` and a stray `=` all need
no escape.

Everything else is text: `**stars**`, backticks, `{`, `;`, `-`, `>`, `1.` and `|` are literal
characters with no interpretation.

### How a name is set

One rule covers every variable in a term, every type name and every constant, and it depends
only on what the name looks like:

| The base is | Set as | Example |
| --- | --- | --- |
| one character | an italic variable | `l_1` is *l*₁ |
| anything else | upright text | `lamb_1` is lamb₁ |

Everything after the first underscore is a subscript, set by the same rules. That is not only
for looks: when reduction renames a binder it counts up from the name it came from, so an `x`
that had to move out of the way becomes `x_1` and still reads as the `x` it was.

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

This is unambiguous because `\` followed by a letter is always a lambda, and it reads the way
LaTeX already does. A `\` at the end of a line has nothing to escape and is text. `\=` is the
one escape a paragraph is likely to need, since a line starting with a bare `=` is a term.

## 2. Grammar

```
prog      : section*

section   : NEWLINE (block NEWLINE)*                a blank line separates one from the next
block     : line | quote | heading | list | termline | defn | inductive
line      : word+
quote     : INDENT section DEDENT
heading   : line NEWLINE quote
list      : (line | heading) (NEWLINE (line | heading))+

defn      : const levels? typing (NEWLINE quote)?   typing required; each level must be an iden
typing    : ":" term                                a type is a term; what level it stands at
                                                    is settled by checking, not by the grammar
inductive : ind levels? ihead-params* typing (NEWLINE quote)
                                                    levels are idens; typing is the indices as
                                                    a Π telescope ending in a sort
ihead-params : "(" iden typing ("," iden typing)* ")"
                                                    the family's parameters; groups may repeat,
                                                    and a later type may use an earlier name
termline  : params? "=" term                        delta-defns still take params from here
params    : iden typing ("," iden typing)*          every free variable of the term, typed; a
                                                    later type may use an earlier name
term      : iden                                    a variable, a nullary definition by name,
                                                    or a level-less former written bare
          | sort                                    a universe: Prop, Type<ℓ>, or Sort<ℓ>
          | "(" term ")"                            bracketing only
          | term term                               application, associating left; in a type,
                                                    a family applied to params and indices
          | term "->" term                          a `&` with a dead binder, grouping right
          | lambda typing term                      abstraction; the binder carries its type
          | quant typing term                       a Π; over a live binder, dependent
          | const levels? tuple                     a call; levels and args must match Δ
          | ind levels? tuple?                      a type former; levels must match Δ; the
                                                    tuple, touching, is params then indices
const     : "@" iden member?                        `@Nat.zero` is one name, `Nat.zero`
member    : "." iden                                no space before the dot; at most one
ind       : "$" iden
tuple     : "(" ")" | "(" term ("," term)* ")"      any terms, in a call
level     : number | level "+" number | "max" levels | "imax" levels | iden
levels    : "<" level ("," level)* ">"              reject empty `<>`; omit only when arity 0
                                                    max/imax take exactly 2 levels

iden      : [_A-Za-z][_A-Za-z0-9]*
number    : [0-9]+                                  leading zeros ignored (`01` → 1)
sort      : "Prop" | "Type" levels | "Sort" levels  Type/Sort: exactly 1 level; Prop takes none
underline : "#" iden
lambda    : "\" iden
quant     : "&" iden
escape    : "\" <char not matching [_A-Za-z]>
text      : <run of characters that is none of the above>
word      : iden | sort | number | const | ind | underline | lambda | quant | escape | text
```

There is **no level inference**. If a definition has level parameters, every call must write
them (`@id<1>() Nat`, not bare `@id() Nat`), and the same goes for a type former
(`$Vec<0>(Nat, n)`, never bare `Vec`). Omit `<>` only when there are zero level params; a
wrong count is `S031` either way. `Prop`, `Type` and `Sort` are reserved and cannot be defined.

The constructor lines of an `inductive` are the `defn`s directly in its `quote`: each has a
typing and nothing else — no levels of its own (they share the family's), no term line — and
its name must be `I.ctor` for the family `$I` (`S032` otherwise). Prose may sit among them.

A former's `tuple` must **touch** the name, or the `>` closing its levels, exactly as a call's
does. It holds every parameter and then every index, and the count must be the former's
arity (`S031`); `$Nat()` is allowed because `Nat` takes none, and `$List()` is not. Bracket
and space are what keep juxtaposition available: `$List Nat` and `$Vec<0> Nat n` are plain
application, and `$Vec<0> (f A) n` applies the former to a bracketed `f A`.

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

Nor does a `defn`. A line is a definition when it is a `const` (optionally with levels) followed
by a `: type`, or when a `const` owns a body — and in every case the head must carry that
typing (`S032` if it does not). A bare `@Name` with neither levels, typing, nor a body is an
ordinary sentence naming a constant. Nothing else belongs on the head, and there is no blank
line between a head and its body — a definition is the two together — so a blank line there is
`S032` as well, rather than quietly making the head a paragraph and the body a quote.

Inside a term, application associates to the left, so `f g x` is `(f g) x`. A binder's body
is the rest of its context, so `\x : Nat f x` is `λx:Nat.(f x)` and `(\x : Nat f) x` is how to
stop it; the binder's type is greedy in the same way, so the body starts where the type stops.
Brackets do nothing but group. A call carries its own brackets, which makes it self-delimiting
and so never in need of more around it; `@F` without them is `S029`. A term contains names,
brackets, application, binders, types and calls and nothing else, so an operator in one, or a
comma where there is nothing to separate, is `S028`.

### Telling an argument that is a type from one that is a term

`term term` and `term type` are the same shape, so `f x` and `f Nat` have to be told apart,
and they are told apart by **what the name was declared to be**. Nothing in the language is
inferred, so by the time an argument is read it is already settled whether it names a type:
either some `@Name : Type` declared it, or a binder standing over it opened it — a
`\X : Type`, a `&X : Type`, or a `X : Type` among the params of the line. Everything
else is a term.

One token decides it, because every type starts with a name, a sort, a bracket or a `&`, and a
bracket is decided by what it opens.

A type in argument position is as greedy as an annotation, so `f Nat -> Nat` takes the whole
arrow; there is no other reading, an arrow being nothing a term could contain.

### Telling a term line from a sentence

`Note: 2 + 2 = 4` is a sentence, and `x : Nat = x` is a term. Both are `iden : … = …`, so the
two are told apart by whether the params parse — and the parse is deliberately lenient in one
direction only:

- A **definition head** is read strictly. `@` is a mark of intent, so once a line opens
  `@Name :` any problem in it is an error rather than a reason to give up and call it prose.
- A **term line** is read softly. A word followed by a colon is far too ordinary a thing to
  write, so a type that does not parse (`S034`) or a name nothing declares as a type (`S035`)
  makes the line prose instead of an error.
- Anything else found while reading params — a duplicate name (`S039`), a binder with no type
  (`S040`) — means the shape did match and the content is wrong, so the error stands.

The cost is that a term line with a misspelt type renders as a sentence. That is a visible
failure, which is the reason to accept it; the alternative is `Note:` being an error.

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

There are four kinds, told apart by the sigil on the head, the type in the head, and whether
the body has a term line in it:

| Head | Body | Is | Δ holds |
| --- | --- | --- | --- |
| `@Nat : Type<0>` | prose, no term line | a **type** axiom | the name, as a type |
| `@suc : Nat -> Nat` | prose, no term line | an **axiom** | a declared type, no params, no body |
| `@two : Nat` | prose and one term line | a **descriptive** definition | the type, the params of its term line, and the term |
| `@id<u> : &X : Sort<u> X -> X` | term line | **universe-polymorphic** | level params, type scheme, params, body |
| `$Vec<u> (A : Type<u>) : $Nat -> Type<u>` | constructors `@Vec.nil : …`, … | an **inductive family** | the former under `$Vec`, each ctor under `Vec.nil`, …, the recursor under `Vec` |

`Prop`, `Type` and `Sort` are reserved: `@Prop : …`, `@Type : …` and `@Sort : …` are `S041`
(and likewise `$Prop`, …).

A descriptive definition takes its params from its term line, not from its head `[fix]`, and
the type in the head is the type of the *body* rather than of the constant seen as a function.
So `@twice : Nat` with a term line `f : Nat -> Nat, x : Nat = f (f x)` is called with two
arguments and has type `Nat`. Exactly one term line among a body's direct blocks is the
right-hand side; two is `S033`.

An **axiom is nullary**. It has no term line and therefore no params, so it is always called
with none and its arrows are what apply it: `@Nat.succ()` has type `Nat -> Nat`, and
`@Nat.succ() @Nat.zero()` is how it is applied. It never unfolds, which is the point of
declaring one.

An **inductive** `$I<ℓ…> (params) : indices -> sort` puts three kinds of constant into Δ,
none of them special to the typing rules:

| Δ key | Is | Type | Written |
| --- | --- | --- | --- |
| `$I` | the **type former**, an axiom with the family's levels | `&params. &indices. sort` | `$I<ℓ…>(params, indices)`, or by juxtaposition |
| `I.c` | each **constructor**, an axiom with the family's levels | `&params. ctorType` | `@I.c<ℓ…>()`, then applied by its arrows |
| `I` | the **recursor**, params and no body | see below | `@I<ℓ…, v>(…)`; there is no `.rec` |

A former is a `const` node like any other (`$Vec<u>(A, n)` is `$Vec<u>` applied to `A` and
then `n`), so conversion, substitution, reduction and `reachable` treat it as they treat any
constant. A family with **no** level params may also be written **bare**, `Nat` or `List Nat`,
wherever no binder, param or definition nearer is called that; the bare name resolves to the
same `$Nat` node and prints back as `Nat`. A family with level params cannot be (`S031`): there
is nowhere to write the levels. Bare `@I` without call brackets is still `S029`.

The typing after the head's colon is the **indices** as a Π telescope, then the sort the
family lands in: `$Vec<u> (A : Type<u>) : $Nat -> Type<u>` has one parameter and one index.
Parameters are fixed across the whole family; indices vary from constructor to constructor.
A constructor line is written in the scope of the parameters, and its type is stored with
them Π-prefixed, which is why `@List.nil()` still takes `A` by arrow:

```
$Vec<u> (A : Type<u>) : $Nat -> Type<u>
  @Vec.nil : $Vec<u>(A, @Nat.zero())
  @Vec.cons : A -> &n : $Nat $Vec<u>(A, n) -> $Vec<u>(A, @Nat.succ() n)
```

The **recursor** takes, in order: the parameters, the motive `m`, one method per constructor,
the indices, and the major premise. For `Vec` it is `@Vec<u, v>(A, m, h_nil, h_cons, i, x)`:

```
m      : &i : Nat $Vec<u>(A, i) -> Sort<v>                 the indices, then the major's type
h_nil  : m @Nat.zero() (@Vec.nil<u>() A)
h_cons : &a : A &n : Nat &a_1 : $Vec<u>(A, n) m n a_1 -> m (@Nat.succ() n) (@Vec.cons<u>() A a n a_1)
i      : Nat
x      : $Vec<u>(A, i)                                        and the result is m i x
```

A method takes the constructor's fields in order, with the **inductive hypothesis** for a
recursive field straight after it, at that field's own indices; it concludes the motive at the
constructor's result indices and the constructor applied to the params and the fields. Every
name the recursor invents — the motive, the major premise, the methods, the hypotheses, a
field written as a bare `->`, an index written without a binder — is picked fresh against
every name the declaration wrote, by suffixing (`m`, `m_1`, …), so a param called `m` or a
field called `x` is never captured. A bare-arrow field is named `a`, an unnamed index `i`.

Reduction includes **ι**: a recursor call whose major premise is `@I.cj<ℓ…>() params fields`
at the family's levels contracts to the j-th method applied to each field, followed for each
recursive field `f` by `@I<ℓ…>(params, m, methods, f's indices, f)` — the recursor again, at
the same levels and with the same params, motive and methods, with the actual params and
earlier fields put into `f`'s index terms **all at once**. Under conversion the major premise
is weakened first, so one that only becomes a constructor after unfolding still reduces.

Three things are checked when an inductive is declared, each with its own code:

- **`S042`** — every constructor's type ends in `$I<its own levels>(params, indices)`, the
  params being exactly the family's parameter variables in order. Only the indices may vary.
- **`S043`** — the family occurs in a field only as the whole of a **direct recursive field**,
  of type exactly `$I<levels>(params, indices)`. Under an arrow (reflexive, or negative), nested
  inside another type (`$List $R`), or in an index, it is refused; nothing is quietly treated
  as non-recursive.
- **`S044`** — no field lives in a universe above the family's: the Sort-level of each field
  type, under the params and the earlier fields, must be provably `≤` the family's. That is
  what refuses `$U : Type<0>` with `@U.mk : Type<0> -> $U`, which would be `Type : Type` again.
  Into exactly Prop the check is skipped, Prop being impredicative; into `Sort<u>`, which may or
  may not be Prop, it is made.

**Elimination from Prop.** A family whose Sort-level is not provably non-zero — `Prop`, or a
`Sort<u>` that might be — eliminates **only into Prop**: its motive returns `Prop`, and its
recursor takes no motive level, only the family's own (`@Eq<u>(…)`, `@True(…)`). A family
provably in `Type` (`Type<u>`, `Sort<u+1>`, `max<u, 1>`) gets the extra motive level `v` and
eliminates into any `Sort<v>`. Asking a Prop family for something in `Type` is a type error in
the motive argument, since `Type<0>` is not `≤ Prop`. This is the conservative half of Lean's
rule; what is left out is listed in §6.

```
$Eq<u> (A : Sort<u>) (a : A) : A -> Prop
  @Eq.refl : $Eq<u>(A, a, a)
```

A **type** axiom (`@Nat : Type<0>`) is still a way a base type comes to exist; inductives are
the preferred spelling when constructors matter. A type name nothing declares is `S035`,
which is also what keeps prose and term lines apart (§2). Declaring a type and then using it
as a term, or the reverse, is `S038`.

A definition head **must** carry a type (`S032` if it does not). A bare `@Name` in prose is
only a mention; `@Name` with a body or levels but no `: type` is an error.

A definition whose term does **not** have the type its head declared is a different thing. It
enters Δ, because taking it out would report a call to it as a name nobody wrote, which is not
what went wrong — but it is **marked faulty** and nothing may be built on it. A call to one has
no type (§3b) and it never unfolds (§4), so a definition is checked *before* its name is in
scope and one bad definition cannot be quietly spent in every term that calls it.

A call is checked only in a `termline`: a name not in Δ is `S030` and a wrong argument count
is `S031`. Prose is never checked, because prose only ever mentions a name.

### 3b. Typing

Nothing is inferred. Every binder, every free variable and every constant carries a written
type, which is why a term line begins by giving its free variables types — those params are
the initial Γ, and a free variable not among them is `S037`.

The system is an **Extended Calculus of Constructions** with Lean-style explicit universe
levels. One grammar is read at every level — a type is a term — and sorts are stored as
Sort-levels (`Prop = 0`, `Type<ℓ> = ℓ+1`). Universes are cumulative on concrete numerals:

```
Prop ≤ Type<0> ≤ Type<1> ≤ Type<2> ≤ …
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
(const)  Γ ⊢ a₁ : σ₁[ℓ…] …            ⟹    Γ ⊢ @F<ℓ…>(a₁…aₙ) : τ[ℓ…][a…]
                                             levels must match F's level arity; then substitute
```

Conversion is the triple **(weak)**, **(form)**, **(conv)** in `term.ts`. Both sides are
reduced to weak-head normal form; their outer constructors are matched; the pieces convert —
including the term indices of a dependent type, so `$Vec<0>(Nat, (\k : Nat k) @Nat.zero())`
is `$Vec<0>(Nat, @Nat.zero())`.
When unfolding delta, level arguments are substituted into the body scheme as well.
Cumulativity is separate: sorts rise along the hierarchy, and Pi-types compare with an
invariant domain and a cumulative codomain. Weakening is silent — Γ is a list the rules
append to. Self-application of a polymorphic identity needs Prop (impredicative); over
`Type<ℓ>` the same Π lives one universe up.

Two types are equal up to α and β, so `ΠX.X→X` and `ΠY.Y→Y` are one type, and so are
`(\X : Type<0> X) Nat` and `Nat`. A type operator is an ordinary definition at kind
`Type<0> -> Type<0>`; a type family is one at kind `Nat -> Type<0>`, or an inductive family
like `$Vec`. Applying a dependent function substitutes into the codomain: that is ordinary β,
and it is what makes `(\n : Nat \x : $Vec<0>(Nat, n) x) @Nat.zero()` have type
`$Vec<0>(Nat, @Nat.zero()) -> $Vec<0>(Nat, @Nat.zero())`.

Universe polymorphism is written with level parameters on the definition head and explicit
levels at every call: `@id<u> : &X : Sort<u> X -> X` with body `\X : Sort<u> \x : X x`,
called as `@id<1>() Nat` (since `Nat : Type<0> = Sort<1>`). A param annotated `Type<0>`
(or `Prop`, or any universe) opens a type variable rather than typing a term one, which is
how a term line says what it is polymorphic in at the type level, and such a param of a
definition takes a type at every call. What is put in reaches the params after it and the
declared type as well, so `@ap : Y` with params `X : Type<0>, Y : Type<0>, f : X -> Y, x : X`
has type `B` at `@ap(Nat, B, g, n)`. A definition's head is therefore read **after** its
body, which is where those names come from — a descriptive definition already took its params
from its term line and declared the type of its body rather than of itself, so the head
already depended on what is written below it.

Γ is a list rather than a map, because (abst) appends to it and the order is what a reader
follows. A later entry shadows an earlier one of the same name, so it is searched from the
right. It holds type variables as well as term ones, written `X:Type<0>`.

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
| inductive | `<div class="definition inductive">`: the head `$I<ℓ…> (params) : typing`, then the body, whose constructor lines render as defns |

In a term, a type former is set as a type — italic in maths, never with call brackets. One
without levels prints as its bare name (`Nat`, `List Nat`); one with levels as `$Vec<u>` in
raw, `Vec<u>` in code and `Vec⟨u⟩` in maths, and once applied, as the tuple it was written
with: `$Vec<u>(A, n)`, `Vec<u>(A, n)`, `Vec⟨u⟩(A, n)`. (A partial application with levels is
printed as a tuple too, which does not read back, since a tuple must be complete.)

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
| a subterm settled | `(rule) M : σ` | a call of no arguments drops its brackets; a redex contracts |

Typing a subterm and contracting it are **one event and one line**. The reason names the call
it settles; the next left is what that call became, so a contraction never appears without
the rule that licensed it.

A binder losing its annotation and Γ gaining an entry are the same event seen from the two
sides. A constant of no arguments is written as a call until its type is settled and as a
name afterwards, because by then that is what it is. A call with a body contracts when it is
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
| `tokens.ts` | The lexer. Scans one line into `const` (with at most one folded `.member`), `ind`, `underline`, `lambda`, `all`, `iden`, `sort`, `number`, `text` (escapes included) and the structural marks, each with its line, its `[start, end)` offsets and the whitespace in front of it. It knows no structure, because a line has none. |
| `ast.ts` | Seven block kinds — `line`, `heading`, `quote`, `list`, `term`, `defn`, `inductive` — plus `ListItem`. Every prose node keeps the tokens it was written with and the lines it spans; a `term` node keeps a parsed `Term`, its params, the type expected of it and the Δ it can reach; a `defn` keeps its name, its declared type, its params and its body; an `inductive` keeps its params, typing, indices, sort, constructors and the recursor it put in Δ. |
| `term.ts` | ECC as one grammar: `Term`/`Type`, Sort-level `Level`, `normalizeLevel` / `levelEq` / `levelLeq` / `levelNeverZero` / `formSort` / `leq`, `substLevels`, `Delta` with `levels`, the parser (levels, sorts, `$I<ℓ>(…)` formers and bare level-less formers, annotations accept term indices up to a kind's arity), free variables, capture-avoiding substitution into every annotation, `reachable`, `size`, **(weak)** / **(form)** / **(conv)** for definitional equality, cumulativity via `leq`, `reduceOnce` / `normalForm` for the derivation's strong reduction, and `Path` with `at`, `replaceAt`, `normaliseAt`. Also inductives: `elaborateInductive` (the constructor checks `S042`–`S044`, fresh names, the recursor telescope and the Prop restriction) and `iota`. |
| `check.ts` | The rules of §3b — including (form), (conv) and (cumul) — producing a `Deriv` tree; `trace`, which writes a tree out as the column of lines of §4; and the comparison of a descriptive definition's declared type against the one derived. A former, a constructor and a recursor are all checked by (const); nothing in it knows about inductives. |
| `tex.ts` | A name to TeX by the rules of §1 under a face, a type, a term with only the brackets that change the reading, written against a `Display` saying which binders and constants are settled, a judgement, and a line of a trace. `texOfSymbol` is the prose-only variant that may name a symbol. Also the KaTeX calls, which are the only place anything touches KaTeX. |
| `parse.ts` | Recursive descent on indentation, carrying Δ. `blocks(depth, scope)` reads runs until a line shallower than `depth` and returns; `run(depth, scope)` collects the lines of one run with their bodies and decides, from how many there are, whether they make a paragraph, a heading or a list. Validating indentation, refusing to consume the blank lines before a dedent, adding a definition to the scope only after its own body is parsed, and the strict/soft split of §2 are the subtle parts. It is also where a descriptive definition is type-checked, because what that decides is whether the name may be called at all, and where an inductive head is read (parameter groups, the typing, a provisional `$I` for the constructor lines) and handed to `elaborateInductive` with the checker as its `sortOf`. |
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
| `S025` | `=` with no term after it, `()`, or a binder with nothing to bind over |
| `S026` | a `(` in a term with no `)` on the line |
| `S027` | a `)` in a term with nothing open to close |
| `S028` | a word a term cannot contain, such as an operator or a stray comma |
| `S029` | `@Name` in a term without the brackets that make it a call |
| `S030` | a term calling a constant nothing in scope defines |
| `S031` | a call given the wrong number of arguments |
| `S032` | a definition head that is not a name and a type, or a blank line between a head and its body |
| `S033` | a definition body holding more than one term line |
| `S034` | a type that does not parse |
| `S035` | a type name nothing in scope declares |
| `S036` | retired: `*` is no longer a sort token |
| `S037` | a free variable in a term line that the params do not give a type |
| `S038` | a type used as a term, or a term used as a type |
| `S039` | the same name given a type twice in one params list |
| `S040` | a binder or a param with no type after it |
| `S041` | a definition whose name is a reserved sort (`Prop`, `Type`, or `Sort`) |
| `S042` | a constructor whose type does not end in its family at the family's own levels and parameters |
| `S043` | the family occurring in a constructor other than as a whole, direct recursive field (v1) |
| `S044` | a constructor field living in a universe above its family's |

`S004` through `S024`, and every `D` code, are retired and must not be reused. They belonged
to a formal layer of definitions, types and name resolution that this language does not have.
The term codes are new numbers for the same reason: an old diagnostic sitting in a cache or a
log must not come to mean something new.

## 6. Deliberate open points

These are decisions taken here that are cheap to reverse:

- `iden` is `[_A-Za-z][_A-Za-z0-9]*` and `number` is `[0-9]+`, ASCII only. Digits alone are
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
  above them. An author who wants a higher universe writes `Type<1>`, `Type<2>`, … or `Sort<ℓ>`.
  (`$` is now the sigil of an inductive type former, which is a different thing.)
- There is no level inference anywhere, formers included: `$Vec<0>(Nat, n)`, never bare `Vec`.
  A family without levels gets its bare spelling because there is nothing to infer.
- A term line with a misspelt type renders as prose rather than an error, which is the price
  of `Note:` being a sentence (§2).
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
  arrives through inductive eliminators (`@Nat`, …) and ι, not through a general fixpoint.
- The system is ECC with Lean-style universes, cumulativity, universe polymorphism, and
  inductive families with parameters, indices, and strictly positive recursive fields
  (direct or arrow-recursive / W-types). There are no tactics.
- A recursor call's derived type is the motive applied to the indices and the major premise,
  `m i x` with `m` substituted, and the derivation shows it as that redex rather than reducing
  it, the same as any other dependent application.
- **Planned: inductives over Prop.** A family in Prop (or in a `Sort<u>` that may be Prop)
  currently eliminates only into Prop. Planned on top of that:
  - *subsingleton elimination*: large elimination for a Prop family with at most one
    constructor, each of whose fields is itself a proof or appears in the result indices —
    `Eq` (so transport into `Type` works), `And`, `True`, `False`, `Acc`;
  - *definitional proof irrelevance*: any two proofs of one proposition convert. With it,
    large elimination from a family with two or more constructors, such as `Or`, stays
    disallowed for good: it would let a function tell apart two proofs that convert;
  - nested inductives (`$List $Tree` as a field type) and mutual inductives, both of which
    `S043` refuses today;
  - structures with named projections, rather than going through the recursor.

  Elimination from Prop is restricted because Prop is impredicative and meant to be
  proof-irrelevant: if a proof of `A ∨ B` could be inspected to produce a `Nat`, or a `Type`,
  then which proof you held would be observable: that contradicts proof irrelevance, rules
  out erasing proofs, and combined with impredicativity is known to be inconsistent
  (Coquand's paradox for large elimination of impredicative sums). Subsingletons are safe
  because there is only ever one way their proof could have been built, so inspecting it
  reveals nothing.
- A `&` whose body never uses what it binds is printed as an arrow. The binder is still in
  the node (as `_`), so α-equality and conversion treat `Nat -> B` and `&x : Nat B` as one.
- A constant is the name rule plus weight, so a one-letter constant is a bold italic letter
  rather than the upright `\mathbf` a vector usually gets. A face alone keeps it one rule
  instead of two, and leaves the shape saying what the name looks like.
- Δ is attached per term block as the closure the term reaches. A page-wide table referenced
  by index would be smaller when many terms share many definitions, at the cost of a second
  thing to keep in step.
