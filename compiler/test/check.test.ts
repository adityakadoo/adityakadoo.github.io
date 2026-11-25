import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../scroll/ast';
import { check, lookup, trace, type Deriv } from '../scroll/check';
import { parseScroll } from '../scroll/parse';
import { arrow, pi, reduceOnce, sameTerm, showTerm, v, TYPE0, type Type } from '../scroll/term';
import { texOfDerived, texOfTerm } from '../scroll/tex';

/** A `&` over a type, which is what the old two-layer grammar called a forall. */
const all = (param: string, body: Type): Type => pi(param, TYPE0, body);
/** A declared type name, which is a variable like any other now. */
const base = v;

const N = base('Nat');
const PRE =
  '@Nat : Type<0>\n\n@B : Type<0>\n\n@zero : Nat\n\n@succ : Nat -> Nat\n\n' +
  '@two : Nat\n  = @succ() (@succ() @zero())\n\n' +
  '@twice : Nat\n  f : Nat -> Nat, x : Nat = f (f x)\n\n';

/** The last term line in a document, wherever it is nested. */
function lastTerm(src: string): Extract<Block, { kind: 'term' }> {
  const found: Extract<Block, { kind: 'term' }>[] = [];
  const walk = (bs: Block[]) => {
    for (const b of bs) {
      if (b.kind === 'term') found.push(b);
      if (b.kind === 'heading' || b.kind === 'quote' || b.kind === 'defn') walk(b.children);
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
  const src = '@Twice : Nat\n  f : Nat -> Nat, x : Nat = f (f x)\n\ny : Nat = @Twice(@succ(), y)\n';
  assert.equal(typed(src), 'Nat');
  assert.deepEqual(rules(treeOf(src)), ['const', 'const', 'var']);
});

test('an axiom is a constant of its declared type, taking nothing', () => {
  assert.equal(typed('= @zero()\n'), 'Nat');
  assert.equal(typed('= @succ()\n'), 'Nat -> Nat');
  assert.equal(typed('= @succ() @zero()\n'), 'Nat');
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
  const src = '@Twice : Nat\n  f : Nat -> Nat, x : Nat = f (f x)\n\nb : B = @Twice(@succ(), b)\n';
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
  assert.equal(typed(`${BAD}= @Bad(@zero())\n`), 'fault: "@Bad" does not have the type it declares, so it has none here');
  // The definition's own block still says what went wrong with the definition itself.
  assert.equal(typed(BAD.trimEnd() + '\n'), 'fault: declared Nat, but the term it is defined by has type Nat -> Nat');
});

test('a faulty definition never unfolds, so nothing it would contribute escapes', () => {
  const BAD = '@Bad : Nat\n  x : Nat = \\y : Nat x\n\n';
  const b = lastTerm(PRE + BAD + '= @Bad(@zero())\n');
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
  const lines = written('= @twice(@succ(), @zero())\n');
  // Opening line is the written term with an empty right; settling starts on the next.
  assert.ok(lines[0].endsWith(' | '), lines[0]);
  // The call being settled still carries brackets on the left.
  assert.ok(lines[1].includes('\\textbf{succ}()'), lines[1]);
  // Once (const) has given `succ` its type, the next left writes it as a name.
  assert.ok(lines[2].includes('\\textbf{succ},'), lines[2]);
  assert.ok(!lines[2].includes('\\textbf{succ}(),'), lines[2]);
});

test('settling a call contracts it, so the column of terms ends at a normal form', () => {
  const { lines, cut } = traced('x : Nat = @twice(@succ(), x)\n');
  assert.equal(cut, false);
  // The line that settles the call still shows the call; the next left is the normal form.
  const settled = lines[lines.length - 2];
  assert.equal(settled.step?.k === 'typed' && settled.step.rule, 'const');
  const done = lines[lines.length - 1];
  assert.equal(texOfTerm(done.term!, 0, done), '\\textbf{succ}\\,(\\textbf{succ}\\,x)');
});

test('a constant met twice gets one line, like a variable, when it does not unfold', () => {
  // `succ` is an axiom, so neither occurrence contracts and the second says nothing new.
  assert.deepEqual(reasons('= @succ() (@succ() @zero())\n'), [
    '-',
    'const',
    'const',
    'appl',
    'appl',
  ]);
});

test('typing a call and contracting it are one line, the root included', () => {
  // Were the two on separate lines the root would read as though it reduced for no reason.
  const { lines } = traced('= @twice(@succ(), @zero())\n');
  const settled = lines[lines.length - 2];
  assert.equal(settled.step?.k === 'typed' && settled.step.rule, 'const');
  // Left is still the call; contraction shows up as the next line's normal form.
  assert.ok(texOfTerm(settled.term!, 0, settled).includes('\\textbf{twice}'), texOfTerm(settled.term!, 0, settled));
});

test('a root that contracted gets a closing line, since its rule spoke of the term before', () => {
  const { lines } = traced('= @twice(@succ(), @zero())\n');
  const close = lines[lines.length - 1];
  // The left carries the normal form; the right is only the type.
  assert.equal(close.step?.k, 'done');
  assert.equal(texOfTerm(close.term!, 0, close), '\\textbf{succ}\\,(\\textbf{succ}\\,\\textbf{zero})');
  assert.equal(close.step && texOfDerived(close.step, close), '\\textit{Nat}');
  // A root that was already normal says it once, with its rule, and stops.
  const normal = traced('= \\x : Nat @twice(@succ(), x)\n').lines;
  assert.equal(normal[normal.length - 1].step?.k, 'typed');
});

test('(conv) keeps the path, so a nested abst is not attributed to its body', () => {
  // Without this, a (conv) around the root made every path one index too deep, and (abst)
  // for `\x : X x` was printed as though it settled the bare variable `x`.
  const src =
    '@List : Type<0> -> Type<0>\n  = \\X : Type<0> X\n\n' +
    '@one : Nat\n  = (\\X : Type<0> \\x : X x) (List Nat) @zero()\n';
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
    '= \\x : Nat @twice(@succ(), x)\n',
    'f : Nat -> Nat, x : Nat = f (f x)\n',
    '= @twice(@succ(), @zero())\n',
    '= @succ() @two()\n',
    'x : Nat = x\n',
  ]) {
    const { lines } = traced(src);
    const last = lines[lines.length - 1].step;
    assert.ok(last && last.k !== 'bind', `${src} ends on nothing`);
  }
});

test('a constant arriving from an unfolding is settled, having been checked where it was defined', () => {
  // `zero` is never walked over here: it comes in when `two` unfolds. It is still a name.
  const lines = written('= @twice(@succ(), @two())\n');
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
  assert.equal(typed(`${ID}= @id() Nat @zero()\n`), 'Nat');
  // Impredicative into Prop: a Pi over Prop may be instantiated at a Pi, itself included.
  assert.equal(typed(`${IDP}= @id() (&X : Prop X -> X) @id()\n`), '&X : Prop X -> X');
});

test('a Pi wants a type and an arrow wants a term, and neither takes the other', () => {
  assert.equal(typed(`${ID}= @id() @zero()\n`), 'fault: this is a term, where the type Type<0> was wanted');
  assert.equal(
    typed('x : Nat = @succ() Nat\n'),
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
  assert.equal(typed(`${AP}= @ap(Nat, Nat, @succ(), @zero())\n`), 'Nat');
  assert.equal(typed(`${AP}g : Nat -> B, n : Nat = @ap(Nat, B, g, n)\n`), 'B');
  assert.equal(
    typed(`${AP}= @ap(@zero(), Nat, @succ(), @zero())\n`),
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
  assert.equal(typed(`${LIST}= (\\X : Type<0> \\x : X x) (List Nat) @zero()\n`), 'List Nat');
  assert.equal(
    typed(`${LIST}@one : Nat\n  = (\\X : Type<0> \\x : X x) (List Nat) @zero()\n`),
    'Nat',
  );
});

// ---- types depending on terms (the last edge) ----------------------------------------

const VEC = '@Vec : Nat -> Type<0>\n  = \\n : Nat Nat\n\n';

test('(Type) forms a kind indexed by a term', () => {
  assert.equal(typed('@Vec : Nat -> Type<0>\n  = \\n : Nat Nat\n'), 'Nat -> Type<0>');
  assert.equal(typed(`${VEC}= Vec @zero()\n`), 'fault: this is a type, where a term belongs');
});

test('a binder over a term may occur in the codomain, which is dependency', () => {
  assert.equal(typed(`${VEC}= \\n : Nat \\x : Vec n x\n`), '&n : Nat Vec n -> Vec n');
});

test('applying a dependent function substitutes the argument into the codomain', () => {
  const src =
    VEC +
    '@idV : &n : Nat Vec n -> Vec n\n' +
    '  = \\n : Nat \\x : Vec n x\n\n' +
    '= @idV() @zero() @zero()\n';
  assert.equal(typed(src), 'Vec @zero()');
});

test('(conv) identifies indices that reduce to the same term', () => {
  assert.equal(typed(`${VEC}x : Vec ((\\k : Nat k) @zero()) = x\n`), 'Vec ((\\k : Nat k) @zero())');
  // Declared at the contractum of the index: conversion has to reduce inside the type.
  assert.equal(
    typed(`${VEC}@z : Vec @zero()\n  x : Vec ((\\k : Nat k) @zero()) = x\n`),
    'Vec @zero()',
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
  assert.equal(typed(`${PRE}= \\X : Sort<1> \\x : X x\n`), '&X : Type<0> X -> X');
});

test('universe-polymorphic id takes an explicit level at every call', () => {
  assert.equal(typed(`${IDU}= @id<1>() Nat @zero()\n`), 'Nat');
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
