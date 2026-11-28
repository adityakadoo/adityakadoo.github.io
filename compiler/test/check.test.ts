import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../scroll/ast';
import { check, lookup, trace, type Deriv } from '../scroll/check';
import { parseScroll } from '../scroll/parse';
import { E } from '../scroll/errors';
import {
  arrow,
  con,
  normalForm,
  pi,
  piTelescope,
  reduceOnce,
  sameTerm,
  showTerm,
  v,
  weak,
  TYPE0,
  type Type,
} from '../scroll/term';
import { texOfDerived, texOfTerm } from '../scroll/tex';

/** A `&` over a type, which is what the old two-layer grammar called a forall. */
const all = (param: string, body: Type): Type => pi(param, TYPE0, body);
/** A declared type name, which is a variable like any other now. */
const base = v;

/** `Nat` from `$Nat`: the type former, a constant under `$Nat` in Δ. */
const N = con('$Nat', []);
const PRE =
  '$Nat : Type<0>\n  @Nat.zero : $Nat\n  @Nat.succ : $Nat -> $Nat\n\n@B : Type<0>\n\n' +
  '@two : Nat\n  = @Nat.succ() (@Nat.succ() @Nat.zero())\n\n' +
  '@twice : Nat\n  f : Nat -> Nat, x : Nat = f (f x)\n\n';

/** The last term line in a document, wherever it is nested. */
function lastTerm(src: string): Extract<Block, { kind: 'term' }> {
  const found: Extract<Block, { kind: 'term' }>[] = [];
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.kind === 'term') found.push(b);
      if (b.kind === 'heading' || b.kind === 'quote' || b.kind === 'defn' || b.kind === 'inductive') {
        walk(b.children);
      }
      if (b.kind === 'list') for (const it of b.items) walk(it.children);
    }
  };
  walk(parseScroll(src).blocks);
  return found[found.length - 1];
}

const checked = (src: string) => {
  const b = lastTerm(PRE + src);
  return check(b.params, b.term, b.delta, b.expect);
};

/** The type the last term line is given, or the reason it is given none. */
function typed(src: string): string {
  const r = checked(src);
  return r.ok ? showTerm(r.deriv.type) : `fault: ${r.fault.message}`;
}

/** Every rule used in the tree, from the root down, left to right. */
function rules(d: Deriv, into: string[] = []): string[] {
  into.push(d.rule);
  for (const p of d.premises) rules(p, into);
  return into;
}

const treeOf = (src: string): Deriv => {
  const r = checked(src);
  assert.ok(r.ok, `expected ${src} to type`);
  return r.deriv;
};

// ---- the four rules ---------------------------------------------------------------------

test('(var) gives a name the type the context has for it', () => {
  assert.equal(typed('x : Nat = x\n'), 'Nat');
  assert.deepEqual(rules(treeOf('x : Nat = x\n')), ['var']);
});

test('(appl) takes the result of the arrow, and wants the argument to be its domain', () => {
  assert.equal(typed('f : Nat -> Nat, x : Nat = f x\n'), 'Nat');
  assert.deepEqual(rules(treeOf('f : Nat -> Nat, x : Nat = f x\n')), ['appl', 'var', 'var']);
});

test('(abst) adds the binder to the context and makes an arrow out of what it finds', () => {
  assert.equal(typed('= \\x : Nat x\n'), 'Nat -> Nat');
  assert.equal(typed('= \\x : Nat \\y : B x\n'), 'Nat -> B -> Nat');
  assert.deepEqual(rules(treeOf('= \\x : Nat x\n')), ['abst', 'var']);
});

test('(const) checks each argument against the param and gives the declared type', () => {
  const src = '@Twice : Nat\n  f : Nat -> Nat, x : Nat = f (f x)\n\ny : Nat = @Twice(@Nat.succ(), y)\n';
  assert.equal(typed(src), 'Nat');
  assert.deepEqual(rules(treeOf(src)), ['const', 'const', 'var']);
});

test('an axiom is a constant of its declared type, taking nothing', () => {
  assert.equal(typed('= @Nat.zero()\n'), 'Nat');
  assert.equal(typed('= @Nat.succ()\n'), 'Nat -> Nat');
  assert.equal(typed('= @Nat.succ() @Nat.zero()\n'), 'Nat');
});

// ---- the context ------------------------------------------------------------------------

test('the context grows going under a binder, and nowhere else', () => {
  const root = treeOf('f : Nat -> Nat = \\x : Nat f x\n');
  assert.deepEqual(
    root.ctx.map((p) => p.name),
    ['f'],
  );
  assert.deepEqual(
    root.premises[0].ctx.map((p) => p.name),
    ['f', 'x'],
  );
});

test('a binder shadows an earlier name of its own, because the context is read from the right', () => {
  assert.equal(typed('x : Nat -> Nat = \\x : Nat x\n'), 'Nat -> Nat');
  assert.deepEqual(lookup([{ name: 'x', type: N }, { name: 'x', type: arrow(N, N) }], 'x'), arrow(N, N));
  assert.equal(lookup([], 'x'), undefined);
});

// ---- what fails -------------------------------------------------------------------------

test('a term that is not a function cannot be applied', () => {
  assert.match(typed('x : Nat, y : Nat = x y\n'), /not a function/);
});

test('an argument of the wrong type is refused', () => {
  assert.match(typed('f : Nat -> Nat, b : B = f b\n'), /type B, where an argument of type Nat/);
});

test('an argument of a call is checked against the param it fills', () => {
  const src = '@Twice : Nat\n  f : Nat -> Nat, x : Nat = f (f x)\n\nb : B = @Twice(@Nat.succ(), b)\n';
  assert.match(typed(src), /where "x" of "@Twice" is Nat/);
});

test('a definition has to have the type it was declared with', () => {
  const r = checked('@Bad : Nat\n  f : Nat -> Nat = f\n');
  assert.ok(!r.ok);
  if (r.ok) return;
  assert.match(r.fault.message, /declared Nat, but the term it is defined by has type Nat -> Nat/);
  // The tree is complete; it is only the last comparison that failed, so it is still shown.
  assert.ok(r.deriv);
});

test('a term line outside a definition has nothing to be compared against', () => {
  assert.equal(typed('= \\x : Nat x\n'), 'Nat -> Nat');
});

test('a definition whose term misses its declared type cannot be called', () => {
  // `@Bad` says Nat and its term is a function, so nothing may be built on it. The call is
  // reported where it stands rather than taken on trust.
  const BAD = '@Bad : Nat\n  x : Nat = \\y : Nat x\n\n';
  assert.equal(typed(`${BAD}= @Bad(@Nat.zero())\n`), 'fault: "@Bad" does not have the type it declares, so it has none here');
  // The definition's own block still says what went wrong with the definition itself.
  assert.equal(typed(BAD.trimEnd() + '\n'), 'fault: declared Nat, but the term it is defined by has type Nat -> Nat');
});

test('a faulty definition never unfolds, so nothing it would contribute escapes', () => {
  const BAD = '@Bad : Nat\n  x : Nat = \\y : Nat x\n\n';
  const b = lastTerm(PRE + BAD + '= @Bad(@Nat.zero())\n');
  assert.equal(reduceOnce(b.term, b.delta), undefined);
});

// ---- the derivation written out ---------------------------------------------------------

const DELTA = (src: string) => lastTerm(PRE + src).delta;
const traced = (src: string) => trace(treeOf(src), DELTA(src));

/** Each line as the two columns read across: the term, then what was derived. */
const written = (src: string): string[] =>
  traced(src).lines.map((l) => {
    // Focus marks the left only; the reason stays plain, matching the renderer.
    const left = l.term
      ? texOfTerm(l.term, 0, { ...l, focus: l.focus, focusAnn: l.focusAnn })
      : '';
    const right = l.step
      ? texOfDerived(l.step, { bare: l.bare, known: l.known, types: l.types })
      : '';
    return `${left} | ${right}`;
  });

/** Just the reasons, named, which is enough to see which lines exist at all. */
const reasons = (src: string): string[] =>
  traced(src).lines.map((l) =>
    !l.step ? '-' : l.step.k === 'typed' ? l.step.rule : l.step.k === 'bind' ? `bind ${l.step.param.name}` : 'ctx',
  );

test('a variable gets no line, because its type was given by the context already', () => {
  // Three nodes, `f`, `x` and the application, and only the application says anything new.
  assert.deepEqual(reasons('f : Nat -> Nat, x : Nat = f x\n'), ['ctx', 'appl']);
  // Two variables, two applications, still nothing for the variables.
  assert.deepEqual(reasons('f : Nat -> Nat, x : Nat = f (f x)\n'), ['ctx', 'appl', 'appl']);
});

test('the walk is leftmost, so the lines read in the order the term reads', () => {
  // Left is the term before the step; the inner application is settled before the outer.
  // Reasons carry only the type: the left already marks the term.
  assert.deepEqual(written('f : Nat -> Nat, x : Nat = f (f x)\n'), [
    'f\\,(f\\,x) | {\\scriptstyle(\\textit{var})}\\;\\;f{:}\\textit{Nat} \\to \\textit{Nat},\\; x{:}\\textit{Nat}',
    'f\\,\\htmlClass{term-focus}{(f\\,x)} | {\\scriptstyle(\\textit{appl})}\\;\\;\\textit{Nat}',
    '\\htmlClass{term-focus}{f\\,(f\\,x)} | {\\scriptstyle(\\textit{appl})}\\;\\;\\textit{Nat}',
  ]);
});

test('a binder gives up its annotation to the context, and the term comes back without it', () => {
  assert.deepEqual(written('= \\x : Nat x\n'), [
    // Opening line: the written term, no focus, empty right (no free variables).
    '\\lambda x{:}\\textit{Nat}.x | ',
    // Only `x:Nat` is marked, matching the (var) typing on the right.
    '\\lambda \\htmlClass{term-focus}{x{:}\\textit{Nat}}.x | {\\scriptstyle(\\textit{var})}\\;\\;x{:}\\textit{Nat}',
    // Next left has lost the annotation; (abst) settles the whole term, reason is the type.
    '\\htmlClass{term-focus}{\\lambda x.x} | {\\scriptstyle(\\textit{abst})}\\;\\;\\textit{Nat} \\to \\textit{Nat}',
  ]);
});

test('binders are opened outermost first, each on its own line', () => {
  // A closed term still opens on the written term; binders follow.
  assert.deepEqual(reasons('= \\f : Nat -> Nat \\x : Nat f x\n'), [
    '-',
    'bind f',
    'bind x',
    'appl',
    'abst',
    'abst',
  ]);
});

test('the opening line is always the written term; free vars fill the right when present', () => {
  const { lines } = traced('f : Nat -> Nat, x : Nat = f x\n');
  const [opening] = lines;
  assert.equal(opening.step?.k, 'ctx');
  assert.equal(opening.focus, undefined);
  // A closed term still opens on the term, with an empty right.
  const closed = traced('= \\x : Nat x\n').lines[0];
  assert.equal(closed.step, undefined);
  assert.equal(closed.focus, undefined);
  assert.ok(closed.term);
  for (const l of lines) {
    const tex = l.step ? texOfDerived(l.step, l) : '';
    assert.ok(!tex.includes('vdash'), tex);
  }
});

test('a reason names its rule before the one thing it adds', () => {
  const { lines } = traced('f : Nat -> Nat, x : Nat = f x\n');
  const tex = texOfDerived(lines[lines.length - 1].step!, lines[lines.length - 1]);
  assert.ok(tex.startsWith('{\\scriptstyle(\\textit{appl})}'), tex);
  assert.equal(tex, '{\\scriptstyle(\\textit{appl})}\\;\\;\\textit{Nat}');
});

test('a bound name arrives in the context with the type it was written with', () => {
  const bind = traced('= \\x : Nat x\n').lines[1];
  assert.equal(bind.step?.k, 'bind');
  if (bind.step?.k !== 'bind') return;
  assert.deepEqual(bind.step.param, { name: 'x', type: N });
});

test('a settled constant of no arguments is a name, so it gives up its brackets', () => {
  const lines = written('= @twice(@Nat.succ(), @Nat.zero())\n');
  // Opening line is the written term with an empty right; settling starts on the next.
  assert.ok(lines[0].endsWith(' | '), lines[0]);
  // The call being settled still carries brackets on the left.
  assert.ok(lines[1].includes('Nat.succ}()'), lines[1]);
  // Once (const) has given `Nat.succ` its type, the next left writes it as a name.
  assert.ok(lines[2].includes('Nat.succ},'), lines[2]);
  assert.ok(!lines[2].includes('Nat.succ}(),'), lines[2]);
});

test('settling a call contracts it, so the column of terms ends at a normal form', () => {
  const { lines, cut } = traced('x : Nat = @twice(@Nat.succ(), x)\n');
  assert.equal(cut, false);
  // The line that settles the call still shows the call; the next left is the normal form.
  const settled = lines[lines.length - 2];
  assert.equal(settled.step?.k === 'typed' && settled.step.rule, 'const');
  const done = lines[lines.length - 1];
  assert.equal(texOfTerm(done.term!, 0, done), '\\textbf{Nat.succ}\\,(\\textbf{Nat.succ}\\,x)');
});

test('a constant met twice gets one line, like a variable, when it does not unfold', () => {
  // `succ` is an axiom, so neither occurrence contracts and the second says nothing new.
  assert.deepEqual(reasons('= @Nat.succ() (@Nat.succ() @Nat.zero())\n'), [
    '-',
    'const',
    'const',
    'appl',
    'appl',
  ]);
});

test('typing a call and contracting it are one line, the root included', () => {
  // Were the two on separate lines the root would read as though it reduced for no reason.
  const { lines } = traced('= @twice(@Nat.succ(), @Nat.zero())\n');
  const settled = lines[lines.length - 2];
  assert.equal(settled.step?.k === 'typed' && settled.step.rule, 'const');
  // Left is still the call; contraction shows up as the next line's normal form.
  assert.ok(texOfTerm(settled.term!, 0, settled).includes('\\textbf{twice}'), texOfTerm(settled.term!, 0, settled));
});

test('a root that contracted gets a closing line, since its rule spoke of the term before', () => {
  const { lines } = traced('= @twice(@Nat.succ(), @Nat.zero())\n');
  const close = lines[lines.length - 1];
  // The left carries the normal form; the right is only the type.
  assert.equal(close.step?.k, 'done');
  assert.equal(texOfTerm(close.term!, 0, close), '\\textbf{Nat.succ}\\,(\\textbf{Nat.succ}\\,\\textbf{Nat.zero})');
  assert.equal(close.step && texOfDerived(close.step, close), '\\textit{Nat}');
  // A root that was already normal says it once, with its rule, and stops.
  const normal = traced('= \\x : Nat @twice(@Nat.succ(), x)\n').lines;
  assert.equal(normal[normal.length - 1].step?.k, 'typed');
});

test('(conv) keeps the path, so a nested abst is not attributed to its body', () => {
  // Without this, a (conv) around the root made every path one index too deep, and (abst)
  // for `\x : X x` was printed as though it settled the bare variable `x`.
  const src =
    '@List : Type<0> -> Type<0>\n  = \\X : Type<0> X\n\n' +
    '@one : Nat\n  = (\\X : Type<0> \\x : X x) (List Nat) @Nat.zero()\n';
  const { lines } = traced(src);
  const abst = lines.find((l) => l.step?.k === 'typed' && l.step.rule === 'abst');
  assert.ok(abst?.step?.k === 'typed');
  if (abst?.step?.k !== 'typed') return;
  assert.equal(abst.step.term.t, 'lam');
  assert.deepEqual(abst.step.path, [0, 0, 0]);
  assert.equal(texOfTerm(abst.step.term, 0, abst, abst.step.path).includes('\\lambda'), true);
});

test('every line of terms ends under a type, however the root was written', () => {
  for (const src of [
    '= \\x : Nat @twice(@Nat.succ(), x)\n',
    'f : Nat -> Nat, x : Nat = f (f x)\n',
    '= @twice(@Nat.succ(), @Nat.zero())\n',
    '= @Nat.succ() @two()\n',
    'x : Nat = x\n',
  ]) {
    const { lines } = traced(src);
    const last = lines[lines.length - 1].step;
    assert.ok(last && last.k !== 'bind', `${src} ends on nothing`);
  }
});

test('a constant arriving from an unfolding is settled, having been checked where it was defined', () => {
  // `zero` is never walked over here: it comes in when `two` unfolds. It is still a name.
  const lines = written('= @twice(@Nat.succ(), @two())\n');
  assert.ok(!lines[lines.length - 1].includes('zero}()'), lines[lines.length - 1]);
});

// ---- the second order ---------------------------------------------------------------------

const ID = '@id : &X : Type<0> X -> X\n  = \\X : Type<0> \\x : X x\n\n';
/** Universe-polymorphic identity: Nat : Type<0> = Sort<1>, so call at level 1. */
const IDU = '@id<u> : &X : Sort<u> X -> X\n  = \\X : Sort<u> \\x : X x\n\n';
/** Identity over Prop — impredicative, so it can be applied to its own type. */
const IDP = '@id : &X : Prop X -> X\n  = \\X : Prop \\x : X x\n\n';

test('a binder annotated Type<0> abstracts over a type, and (abst) gives it a Pi', () => {
  assert.equal(typed('= \\X : Type<0> \\x : X x\n'), '&X : Type<0> X -> X');
  // The same four rules as before: a type binder is an abstraction like any other.
  assert.deepEqual(rules(treeOf('= \\X : Type<0> \\x : X x\n')), ['abst', 'abst', 'var']);
});

test('(appl) over a type instantiates the Pi it is applied to', () => {
  assert.equal(typed(`${ID}= @id() Nat\n`), 'Nat -> Nat');
  assert.equal(typed(`${ID}= @id() Nat @Nat.zero()\n`), 'Nat');
  // Impredicative into Prop: a Pi over Prop may be instantiated at a Pi, itself included.
  assert.equal(typed(`${IDP}= @id() (&X : Prop X -> X) @id()\n`), '&X : Prop X -> X');
});

test('a Pi wants a type and an arrow wants a term, and neither takes the other', () => {
  assert.equal(typed(`${ID}= @id() @Nat.zero()\n`), 'fault: this is a term, where the type Type<0> was wanted');
  assert.equal(
    typed('x : Nat = @Nat.succ() Nat\n'),
    'fault: this is a type, where a term of type Nat was wanted',
  );
});

test('a "&" over a term is the arrow it was always a way of writing', () => {
  assert.equal(typed('f : &x : Nat B, y : Nat = f y\n'), 'B');
  // Which is to say the two parse to one type, binder and all.
  assert.ok(sameTerm(lastTerm(PRE + 'f : &x : Nat B = f\n').params[0].type, arrow(N, base('B'))));
});

test('a Pi is equal up to the name it binds', () => {
  // Declared with one name, defined with another, and the comparison still goes through.
  assert.equal(typed('@id : &Y : Type<0> Y -> Y\n  = \\X : Type<0> \\x : X x\n'), '&X : Type<0> X -> X');
  assert.ok(sameTerm(all('X', arrow(base('X'), base('X'))), all('Y', arrow(base('Y'), base('Y')))));
});

test('a param annotated Type<0> opens a type variable, for the params after it and the term', () => {
  assert.equal(typed('X : Type<0>, x : X = x\n'), 'X');
  // A constant can take one too, and what is put in reaches its declared type.
  const AP = '@ap : Y\n  X : Type<0>, Y : Type<0>, f : X -> Y, x : X = f x\n\n';
  assert.equal(typed(`${AP}= @ap(Nat, Nat, @Nat.succ(), @Nat.zero())\n`), 'Nat');
  assert.equal(typed(`${AP}g : Nat -> B, n : Nat = @ap(Nat, B, g, n)\n`), 'B');
  assert.equal(
    typed(`${AP}= @ap(@Nat.zero(), Nat, @Nat.succ(), @Nat.zero())\n`),
    'fault: this has type Nat, where "X" of "@ap" is Type<0>',
  );
});

test('a type may stand inside a term but not be the whole of one', () => {
  assert.equal(typed('X : Type<0>, x : X = X\n'), 'fault: this is a type, where a term belongs');
  assert.equal(typed('= Nat\n'), 'fault: this is a type, where a term belongs');
});

test('instantiating substitutes into the annotations the body carries', () => {
  const b = lastTerm(PRE + '= (\\X : Type<0> \\x : X x) Nat\n');
  const { steps } = { steps: [b.term, reduceOnce(b.term, b.delta)!] };
  assert.equal(texOfTerm(steps[1]), '\\lambda x{:}\\textit{Nat}.x');
});

test('a binder that would catch a type going in is moved aside first', () => {
  // Instantiating the outer binder at `X` would otherwise let the inner one capture it.
  const b = lastTerm(`${PRE}X : Type<0> = (\\Y : Type<0> \\X : Type<0> \\f : Y -> X f) X\n`);
  const once = reduceOnce(b.term, b.delta)!;
  // The inner binder was `X` too, and `X` is what went in, so it stood aside as `X_1`.
  assert.equal(texOfTerm(once), '\\lambda X_{1}{:}\\textbf{Type}_{0}.\\lambda f{:}X \\to X_{1}.f');
});


// ---- types depending on types --------------------------------------------------------

const LIST = '@List : Type<0> -> Type<0>\n  = \\X : Type<0> X\n\n';

test('a kind is a type of types, so Type<0> -> Type<0> may be declared and inhabited', () => {
  assert.equal(typed('@List : Type<0> -> Type<0>\n  = \\X : Type<0> X\n'), 'Type<0> -> Type<0>');
  assert.equal(typed(`${LIST}= List Nat\n`), 'fault: this is a type, where a term belongs');
});

test('(conv) lets a type written as a redex stand where its contractum was wanted', () => {
  // List Nat reduces to Nat, so a term of type Nat has type List Nat too.
  assert.equal(typed(`${LIST}x : List Nat = x\n`), 'List Nat');
  // The derived type is still written List Nat; conversion is what lets zero fill it.
  assert.equal(typed(`${LIST}= (\\X : Type<0> \\x : X x) (List Nat) @Nat.zero()\n`), 'List Nat');
  assert.equal(
    typed(`${LIST}@one : Nat\n  = (\\X : Type<0> \\x : X x) (List Nat) @Nat.zero()\n`),
    'Nat',
  );
});

// ---- types depending on terms (the last edge) ----------------------------------------

const VEC = '@Vec : Nat -> Type<0>\n  = \\n : Nat Nat\n\n';

test('(Type) forms a kind indexed by a term', () => {
  assert.equal(typed('@Vec : Nat -> Type<0>\n  = \\n : Nat Nat\n'), 'Nat -> Type<0>');
  assert.equal(typed(`${VEC}= Vec @Nat.zero()\n`), 'fault: this is a type, where a term belongs');
});

test('a binder over a term may occur in the codomain, which is dependency', () => {
  assert.equal(typed(`${VEC}= \\n : Nat \\x : Vec n x\n`), '&n : Nat Vec n -> Vec n');
});

test('applying a dependent function substitutes the argument into the codomain', () => {
  const src =
    VEC +
    '@idV : &n : Nat Vec n -> Vec n\n' +
    '  = \\n : Nat \\x : Vec n x\n\n' +
    '= @idV() @Nat.zero() @Nat.zero()\n';
  assert.equal(typed(src), 'Vec @Nat.zero()');
});

test('(conv) identifies indices that reduce to the same term', () => {
  assert.equal(typed(`${VEC}x : Vec ((\\k : Nat k) @Nat.zero()) = x\n`), 'Vec ((\\k : Nat k) @Nat.zero())');
  // Declared at the contractum of the index: conversion has to reduce inside the type.
  assert.equal(
    typed(`${VEC}@z : Vec @Nat.zero()\n  x : Vec ((\\k : Nat k) @Nat.zero()) = x\n`),
    'Vec @Nat.zero()',
  );
});

// ---- cumulativity ---------------------------------------------------------------------

test('(cumul) lifts a type along Prop ≤ Type<0> ≤ Type<1> ≤ …', () => {
  // Nat : Type<0> ≤ Type<1>, so an identity over Type<1> accepts Nat.
  const ID1 = '@id1 : &X : Type<1> X -> X\n  = \\X : Type<1> \\x : X x\n\n';
  assert.equal(typed(`${ID1}= @id1() Nat\n`), 'Nat -> Nat');
  assert.deepEqual(rules(treeOf(`${ID1}= @id1() Nat\n`)).includes('cumul'), true);
});

test('Prop, Type and Sort cannot be redefined', () => {
  assert.throws(() => parseScroll('@Prop : Type<0>\n'), (e: { code?: string }) => e.code === 'S041');
  assert.throws(() => parseScroll('@Type : Type<1>\n'), (e: { code?: string }) => e.code === 'S041');
  assert.throws(() => parseScroll('@Sort : Type<1>\n'), (e: { code?: string }) => e.code === 'S041');
});

test('Type<0> is accepted and means Type<0>', () => {
  assert.equal(typed('@Nat : Type<0>\n\n= \\X : Type<0> \\x : X x\n'), '&X : Type<0> X -> X');
});

test('Sort<0> is definitionally Prop, and Sort<n+1> is Type<n>', () => {
  assert.equal(typed('= \\X : Sort<0> \\x : X x\n'), '&X : Prop X -> X');
  assert.equal(typed('= \\X : Sort<1> \\x : X x\n'), '&X : Type<0> X -> X');
});

test('universe-polymorphic id takes an explicit level at every call', () => {
  assert.equal(typed(`${IDU}= @id<1>() Nat @Nat.zero()\n`), 'Nat');
  assert.equal(typed(`${IDU}= @id<1>() Nat\n`), 'Nat -> Nat');
  // No inference: omitting levels when the def has them is an error.
  assert.throws(() => parseScroll(`${IDU}= @id() Nat\n`), (e: { code?: string }) => e.code === 'S031');
  // Wrong level arity.
  assert.throws(() => parseScroll(`${IDU}= @id<1, 2>() Nat\n`), (e: { code?: string }) => e.code === 'S031');
});

test('empty level brackets are rejected', () => {
  assert.throws(() => parseScroll('@Nat : Type<>\n'), (e: { code?: string }) => e.code === 'S034');
  assert.throws(() => parseScroll('@id<> : Nat\n'), (e: { code?: string }) => e.code === 'S032');
});

test('leading zeros on level numerals are ignored', () => {
  assert.equal(typed('= \\X : Type<01> \\x : X x\n'), '&X : Type<1> X -> X');
  assert.equal(typed('= \\X : Sort<00> \\x : X x\n'), '&X : Prop X -> X');
});

// ---- inductives -------------------------------------------------------------------------

const NAT = '$Nat : Type<0>\n  @Nat.zero : $Nat\n  @Nat.succ : $Nat -> $Nat\n\n';

test('an inductive registers a type former, constructors, and a recursor under the same name', () => {
  const doc = parseScroll(NAT);
  assert.equal(doc.blocks[0].kind, 'inductive');
  // Bare Nat is a type; @Nat is the recursor (needs a call).
  assert.equal(typed(`${NAT}= \\x : Nat x\n`), 'Nat -> Nat');
  assert.throws(() => parseScroll(`${NAT}= @Nat\n`), (e: { code?: string }) => e.code === 'S029');
  assert.equal(typed(`${NAT}= @Nat.zero()\n`), 'Nat');
  assert.equal(typed(`${NAT}= @Nat.succ() @Nat.zero()\n`), 'Nat');
});

test('ι reduces the recursor at a constructor', () => {
  const idMotive =
    '@Nat<1>(\\n : Nat Nat, @Nat.zero(), \\n : Nat \\ih : Nat @Nat.succ() ih, ';
  const zeroSrc = `${NAT}= ${idMotive}@Nat.zero())\n`;
  const succSrc = `${NAT}= ${idMotive}@Nat.succ() @Nat.zero())\n`;
  // The derived type is motive applied to the target; weak-head brings it to Nat.
  const zero = lastTerm(zeroSrc);
  const zeroChecked = check(zero.params, zero.term, zero.delta, zero.expect);
  assert.ok(zeroChecked.ok);
  assert.equal(showTerm(weak(zeroChecked.deriv.type, zero.delta)), 'Nat');

  const succ = lastTerm(succSrc);
  const succChecked = check(succ.params, succ.term, succ.delta, succ.expect);
  assert.ok(succChecked.ok);
  assert.equal(showTerm(weak(succChecked.deriv.type, succ.delta)), 'Nat');

  assert.equal(showTerm(reduceOnce(zero.term, zero.delta)!), '@Nat.zero()');

  // ι yields method_succ applied to n and the IH; beta then gives @Nat.succ() n.
  assert.equal(showTerm(normalForm(succ.term, succ.delta).term), '@Nat.succ() @Nat.zero()');
});

test('List with a parameter is a non-indexed family', () => {
  const list =
    '$List (A : Type<0>) : Type<0>\n  @List.nil : $List A\n  @List.cons : A -> $List A -> $List A\n\n';
  assert.equal(typed(`${list}= @List.nil() Nat\n`), 'List Nat');
  assert.equal(
    typed(`${list}= @List.cons() Nat @Nat.zero() (@List.nil() Nat)\n`),
    'List Nat',
  );
  const b = lastTerm(
    NAT +
      list +
      `= @List<1>(Nat, \\xs : List Nat Nat, @Nat.zero(), ` +
      `\\h : Nat \\t : List Nat \\ih : Nat @Nat.succ() ih, @List.nil() Nat)\n`,
  );
  assert.equal(showTerm(reduceOnce(b.term, b.delta)!), '@Nat.zero()');
});

// ---- indexed families, validity, Prop ---------------------------------------------------

const LISTI =
  '$List (A : Type<0>) : Type<0>\n  @List.nil : $List A\n  @List.cons : A -> $List A -> $List A\n\n';
const VECI =
  '$Vec<u> (A : Type<u>) : $Nat -> Type<u>\n' +
  '  @Vec.nil : $Vec<u>(A, @Nat.zero())\n' +
  '  @Vec.cons : A -> &n : $Nat $Vec<u>(A, n) -> $Vec<u>(A, @Nat.succ() n)\n\n';
const EQ = '$Eq<u> (A : Sort<u>) (a : A) : A -> Prop\n  @Eq.refl : $Eq<u>(A, a, a)\n\n';
const TRUE = '$True : Prop\n  @True.intro : $True\n\n';

/** The inductive block called `name`, from PRE and `src`. */
const inductiveOf = (src: string, name: string) => {
  const b = parseScroll(PRE + src).blocks.find((x) => x.kind === 'inductive' && x.name === name);
  assert.ok(b?.kind === 'inductive', `no inductive ${name}`);
  return b as Extract<Block, { kind: 'inductive' }>;
};

/** The recursor's full type, its params folded back into a Π, as `showTerm` prints it. */
const recursorType = (src: string, name: string) => {
  const r = inductiveOf(src, name).recursor;
  return showTerm(piTelescope(r.params, r.type));
};

const failsWith = (src: string, code: string) =>
  assert.throws(() => parseScroll(PRE + src), (e: { code?: string }) => e.code === code, src);

test('the type former is a constant of its own, under $I, apart from the recursor under I', () => {
  const { delta } = lastTerm(`${PRE}${VECI}= @Vec.nil<0>() Nat\n`);
  assert.equal(showTerm(delta.$Vec.type), 'Type<u> -> Nat -> Type<u>');
  assert.deepEqual(delta.$Vec.levels, ['u']);
  assert.deepEqual(delta.$Vec.params, []);
  assert.equal(delta.$Vec.body, undefined);
  assert.equal(delta.Vec, undefined, 'the recursor is not reached unless called');
  // Bare `Nat` and `$Nat` are one node.
  assert.ok(sameTerm(lastTerm(`${PRE}= \\x : $Nat x\n`).term, lastTerm(`${PRE}= \\x : Nat x\n`).term));
});

test('an indexed family types its constructors at the indices they build', () => {
  assert.equal(typed(`${VECI}= @Vec.nil<0>() Nat\n`), '$Vec<0>(Nat, @Nat.zero())');
  assert.equal(
    typed(`${VECI}= @Vec.cons<0>() Nat @Nat.zero() @Nat.zero() (@Vec.nil<0>() Nat)\n`),
    '$Vec<0>(Nat, @Nat.succ() @Nat.zero())',
  );
  // The index is checked: a vector of length zero is not one of length one.
  assert.match(
    typed(`${VECI}= @Vec.cons<0>() Nat @Nat.zero() (@Nat.succ() @Nat.zero()) (@Vec.nil<0>() Nat)\n`),
    /^fault: this has type \$Vec<0>\(Nat, @Nat.zero\(\)\), where an argument of type \$Vec<0>\(Nat, @Nat.succ\(\) @Nat.zero\(\)\)/,
  );
  // Params may depend on earlier ones on a term line, so an index can be a variable.
  assert.equal(typed(`${VECI}n : Nat, xs : $Vec<0>(Nat, n) = xs\n`), '$Vec<0>(Nat, n)');
  // Juxtaposition after the levels is application too.
  assert.equal(typed(`${VECI}n : Nat, xs : $Vec<0> Nat n = xs\n`), '$Vec<0>(Nat, n)');
});

test('a recursor takes params, motive, methods, indices and the major premise, in that order', () => {
  assert.equal(
    recursorType('', 'Nat'),
    '&m : Nat -> Sort<v> m @Nat.zero() -> (&a : Nat m a -> m (@Nat.succ() a)) -> (&x : Nat m x)',
  );
  assert.equal(
    recursorType(LISTI, 'List'),
    '&A : Type<0> &m : List A -> Sort<v> m (@List.nil() A) -> ' +
      '(&a : A &a_1 : List A m a_1 -> m (@List.cons() A a a_1)) -> (&x : List A m x)',
  );
  assert.equal(
    recursorType(VECI, 'Vec'),
    '&A : Type<u> &m : (&i : Nat $Vec<u>(A, i) -> Sort<v>) m @Nat.zero() (@Vec.nil<u>() A) -> ' +
      '(&a : A &n : Nat &a_1 : $Vec<u>(A, n) m n a_1 -> m (@Nat.succ() n) (@Vec.cons<u>() A a n a_1)) -> ' +
      '(&i : Nat &x : $Vec<u>(A, i) m i x)',
  );
  assert.deepEqual(inductiveOf(VECI, 'Vec').recursor.levels, ['u', 'v']);
});

test('the names a recursor invents are fresh for everything written beside them', () => {
  // A param called `m`, a field called `x`, a field called `ih_x`, and a dead binder whose
  // usual name `a` is a param: none of them may be captured.
  const W = '$W (m : Type<0>) : Type<0>\n  @W.mk : &x : m &ih_x : $W m $W m\n\n';
  assert.equal(
    recursorType(W, 'W'),
    '&m : Type<0> &m_1 : W m -> Sort<v> (&x : m &ih_x : W m m_1 ih_x -> m_1 (@W.mk() m x ih_x)) -> (&x_1 : W m m_1 x_1)',
  );
  const P = '$P (a : Type<0>) : Type<0>\n  @P.mk : a -> $P a\n\n';
  assert.equal(recursorType(P, 'P'), '&a : Type<0> &m : P a -> Sort<v> (&a_1 : a m (@P.mk() a a_1)) -> (&x : P a m x)');
  // And ι still finds the right field under the fresh names.
  const b = lastTerm(
    `${PRE}${W}w : $W Nat = @W<1>(Nat, \\y : $W Nat Nat, \\x : Nat \\y : $W Nat \\ih : Nat x, @W.mk() Nat @Nat.zero() w)\n`,
  );
  assert.equal(showTerm(normalForm(b.term, b.delta).term), '@Nat.zero()');
});

const LEN =
  '@Vec<0, 1>(Nat, \\n : Nat \\xs : $Vec<0>(Nat, n) Nat, @Nat.zero(), ' +
  '\\a : Nat \\n : Nat \\xs : $Vec<0>(Nat, n) \\ih : Nat @Nat.succ() ih, ';

test('ι on an indexed family builds each hypothesis at the indices of its field', () => {
  const nil = lastTerm(`${PRE}${VECI}= ${LEN}@Nat.zero(), @Vec.nil<0>() Nat)\n`);
  assert.equal(showTerm(reduceOnce(nil.term, nil.delta)!), '@Nat.zero()');

  const cons = lastTerm(
    `${PRE}${VECI}= ${LEN}@Nat.succ() @Nat.zero(), @Vec.cons<0>() Nat @Nat.zero() @Nat.zero() (@Vec.nil<0>() Nat))\n`,
  );
  // The method gets a, n, xs and then the recursor at index n := zero, on xs := nil.
  assert.equal(
    showTerm(reduceOnce(cons.term, cons.delta)!),
    '(\\a : Nat \\n : Nat \\xs : $Vec<0>(Nat, n) \\ih : Nat @Nat.succ() ih) @Nat.zero() @Nat.zero() (@Vec.nil<0>() Nat) ' +
      `${LEN}@Nat.zero(), @Vec.nil<0>() Nat)`,
  );
  assert.equal(showTerm(normalForm(cons.term, cons.delta).term), '@Nat.succ() @Nat.zero()');
  const r = check(cons.params, cons.term, cons.delta, cons.expect);
  assert.ok(r.ok);
  assert.equal(showTerm(weak(r.deriv.type, cons.delta)), 'Nat');
});

test('a former takes its levels at every use site, explicitly, with the arity it declared', () => {
  failsWith(`${VECI}= \\x : $Vec(Nat, @Nat.zero()) x\n`, E.BAD_ARITY);
  failsWith(`${VECI}= \\x : $Vec<0, 1>(Nat, @Nat.zero()) x\n`, E.BAD_ARITY);
  failsWith(`${VECI}= \\x : $Vec<0>(Nat) x\n`, E.BAD_ARITY);
  failsWith(`${VECI}= \\x : $Vec<0>(Nat, @Nat.zero(), @Nat.zero()) x\n`, E.BAD_ARITY);
  failsWith('= \\x : $Nat<0> x\n', E.BAD_ARITY);
  // A family with levels has nowhere to write them when spelt bare.
  failsWith(`${VECI}= \\x : Vec Nat @Nat.zero() x\n`, E.BAD_ARITY);
  failsWith('= \\x : $Nope x\n', E.UNKNOWN_TYPE);
});

test('a nullary former may take an empty tuple, and only a nullary one', () => {
  assert.equal(typed('= \\x : $Nat() x\n'), 'Nat -> Nat');
  assert.equal(typed(`${LISTI}= \\x : $List(Nat) x\n`), 'List Nat -> List Nat');
  assert.equal(typed(`${LISTI}= \\x : $List Nat x\n`), 'List Nat -> List Nat');
  failsWith(`${LISTI}= \\x : $List() x\n`, E.BAD_ARITY);
});

test('a constructor has to build its own family at its own levels and params (S042)', () => {
  failsWith('$Bad : Type<0>\n  @Bad.mk : $Nat\n\n', E.BAD_CTOR_RESULT);
  failsWith('$Bad : Type<0>\n  @Bad.mk : $Bad -> Type<0>\n\n', E.BAD_CTOR_RESULT);
  failsWith('@B : Type<0>\n\n$L (A : Type<0>) : Type<0>\n  @L.nil : $L B\n\n', E.BAD_CTOR_RESULT);
  failsWith('$P<u, v> : Type<0>\n  @P.mk : $P<v, u>\n\n', E.BAD_CTOR_RESULT);
});

test('non-strictly-positive occurrences of the family are refused (S043)', () => {
  // Negative (in a domain), nested inside another type, and occurring in a domain of a branching field.
  failsWith('$Bad : Type<0>\n  @Bad.mk : ($Bad -> $Nat) -> $Bad\n\n', E.BAD_RECURSIVE_OCCURRENCE);
  failsWith('$Bad2 : Type<0>\n  @Bad2.mk : ($Bad2 -> $Bad2) -> $Bad2\n\n', E.BAD_RECURSIVE_OCCURRENCE);
  failsWith(`${LISTI}$R : Type<0>\n  @R.mk : $List $R -> $R\n\n`, E.BAD_RECURSIVE_OCCURRENCE);
});

test('strictly positive arrow-recursive fields (W-types / PSet) elaborate and ι-reduce', () => {
  const PSET =
    '$PSet<u> : Type<u+1>\n' +
    '  @PSet.mk : &a : Type<u> (a -> $PSet<u>) -> $PSet<u>\n\n';
  assert.equal(
    recursorType(PSET, 'PSet'),
    '&m : $PSet<u> -> Sort<v> (&a : Type<u> &a_1 : a -> $PSet<u> (&x : a m (a_1 x)) -> m (@PSet.mk<u>() a a_1)) -> (&x_1 : $PSet<u> m x_1)',
  );
  // Build a Nat-branching tree and ι-reduce its recursor: IH is `\x : Nat @T(…, f x)`.
  const TREE =
    '$Tree : Type<0>\n' +
    '  @Tree.leaf : $Tree\n' +
    '  @Tree.node : ($Nat -> $Tree) -> $Tree\n\n';
  const depthZero =
    `${PRE}${TREE}= @Tree<1>(\\t : Tree Nat, @Nat.zero(), ` +
    '\\f : Nat -> Tree \\ih : Nat -> Nat @Nat.succ() (ih @Nat.zero()), ' +
    '@Tree.node() (\\n : Nat @Tree.leaf()))\n';
  const b = lastTerm(depthZero);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
  assert.equal(showTerm(normalForm(b.term, b.delta).term), '@Nat.succ() @Nat.zero()');
});

test('no field may live in a universe above its family (S044)', () => {
  failsWith('$U : Type<0>\n  @U.mk : Type<0> -> $U\n\n', E.CTOR_UNIVERSE);
  // A possibly-Prop `Sort<u>` is still checked.
  failsWith('$Big<u> : Sort<u>\n  @Big.mk : Type<0> -> $Big<u>\n\n', E.CTOR_UNIVERSE);
  // Exactly Prop is impredicative, so a large field is fine there.
  assert.ok(parseScroll('$Ex : Prop\n  @Ex.intro : &X : Type<0> X -> $Ex\n'));
  // At or below the family's own universe is fine, parameters included.
  assert.ok(inductiveOf(VECI, 'Vec'));
});

test('a Prop family eliminates only into Prop, and takes no motive level', () => {
  assert.equal(typed(`${TRUE}= @True.intro()\n`), 'True');
  assert.equal(recursorType(TRUE, 'True'), '&m : True -> Prop m @True.intro() -> (&x : True m x)');
  assert.deepEqual(inductiveOf(TRUE, 'True').recursor.levels, []);
  assert.equal(
    recursorType(EQ, 'Eq'),
    '&A : Sort<u> &a : A &m : (&i : A $Eq<u>(A, a, i) -> Prop) m a (@Eq.refl<u>() A a) -> (&i : A &x : $Eq<u>(A, a, i) m i x)',
  );
  assert.deepEqual(inductiveOf(EQ, 'Eq').recursor.levels, ['u']);
  // A family that may be Prop (`Sort<u>`) is treated as one.
  assert.deepEqual(inductiveOf('$Box<u> (A : Sort<u>) : Sort<u>\n  @Box.mk : A -> $Box<u>(A)\n\n', 'Box').recursor.levels, ['u']);
});

test('the Prop recursor transports along an equation, and reduces at refl', () => {
  const src =
    `${PRE}${EQ}P : Nat -> Prop, h : P @Nat.zero() = ` +
    '@Eq<1>(Nat, @Nat.zero(), \\i : Nat \\e : $Eq<1>(Nat, @Nat.zero(), i) P i, h, @Nat.zero(), @Eq.refl<1>() Nat @Nat.zero())\n';
  const b = lastTerm(src);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
  assert.equal(showTerm(weak(r.deriv.type, b.delta)), 'P @Nat.zero()');
  assert.equal(showTerm(normalForm(b.term, b.delta).term), 'h');
});

test('eliminating a Prop family into Type is refused by the checker', () => {
  assert.match(
    typed(`${TRUE}= @True(\\t : True Nat, @Nat.zero(), @True.intro())\n`),
    /where "m" of "@True" is True -> Prop/,
  );
  assert.match(
    typed(
      `${EQ}= @Eq<1>(Nat, @Nat.zero(), \\i : Nat \\e : $Eq<1>(Nat, @Nat.zero(), i) Nat, ` +
        '@Nat.zero(), @Nat.zero(), @Eq.refl<1>() Nat @Nat.zero())\n',
    ),
    /where "m" of "@Eq" is/,
  );
  // And there is no motive level to ask for a larger one with.
  failsWith(`${TRUE}= @True<1>(\\t : True Nat, @Nat.zero(), @True.intro())\n`, E.BAD_ARITY);
});

test('(cumul) keeps the path in trace, so nested steps do not shift', () => {
  const ID1 = '@id1 : &X : Type<1> X -> X\n  = \\X : Type<1> \\x : X x\n\n';
  const { lines } = traced(`${ID1}= @id1() Nat @Nat.zero()\n`);
  const cumul = lines.find((l) => l.step?.k === 'typed' && l.step.rule === 'cumul');
  assert.equal(cumul, undefined); // Nat stands above the term level, so its cumul stays out of the term trace
  // A root-level cumulativity (e.g. a type-level term) must not shift inner paths.
  const src = '@lift : Type<1>\n  = Nat\n';
  const b = lastTerm(`${PRE}${src}`);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok);
  assert.equal(r.deriv.rule, 'cumul');
  const tr = trace(r.deriv, b.delta);
  const last = tr.lines[tr.lines.length - 1];
  assert.equal(last.step?.k, 'typed');
  if (last.step?.k === 'typed') assert.deepEqual(last.step.path, []);
});
