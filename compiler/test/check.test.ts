import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../scroll/ast';
import { check, lookup, trace, type Deriv } from '../scroll/check';
import { parseScroll } from '../scroll/parse';
import { renderHtml } from '../scroll/render';
import { E } from '../scroll/errors';
import {
  arrow,
  con,
  normalForm,
  pi,
  piTelescope,
  reduceOnce,
  sameTerm,
  showLevel,
  showTerm,
  v,
  weak,
  TYPE0,
  type Type,
} from '../scroll/term';
import { keywordHtml, showCode, showRaw } from '../scroll/print';
import { texOfDerived, texOfTerm } from '../scroll/tex';

/** A `Π` over a type, which is what a binder annotated `Type_0` is. */
const all = (param: string, body: Type): Type => pi(param, TYPE0, body);
/** A declared type name, which is a variable like any other now. */
const base = v;

/** `Nat` from `Nat`: the type former, a constant under `$Nat` in Δ. */
const N = con('$Nat', []);
const PRE =
  'Nat: Type_0\n  zero: Nat = _\n  succ: Nat -> Nat = _\n\nB: Type_0 = _\n\n' +
  'sc: Nat -> Nat = _\n\n' +
  'two: Nat = Nat.succ (Nat.succ Nat.zero)\n\n' +
  'twice<f: Nat -> Nat, x: Nat>: Nat = f (f x)\n\n';

/**
 * A term in a context: the last line of `src` may be `x: Nat, y: Nat |- term`, which is the
 * constant `probe<x: Nat, y: Nat>` whose body is the term. A term line has no params of its
 * own, so this is how a term gets free variables, and Γ at the root of its derivation.
 */
const withContext = (src: string): string => {
  const lines = src.trimEnd().split('\n');
  const last = lines.length - 1;
  const at = lines[last].indexOf(' |- ');
  if (at < 0) return `${lines.join('\n')}\n`;
  lines[last] = `probe<${lines[last].slice(0, at)}>: Nat\n  = ${lines[last].slice(at + 4)}`;
  return `${lines.join('\n')}\n`;
};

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

/** The last term of `src` after PRE, with a context if its last line has one. */
const lastOf = (src: string) => lastTerm(PRE + withContext(src));

const checked = (src: string) => {
  const b = lastOf(src);
  // The declared type is for the definition's own block; the derivation is of the term alone,
  // unless the source is a definition whose type is the point.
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

/** The derivation of a term, ignoring the type the probe constant declared for it. */
const treeOf = (src: string): Deriv => {
  const b = lastOf(src);
  const r = check(b.params, b.term, b.delta);
  assert.ok(r.ok, `expected ${src} to type`);
  return r.deriv;
};

/** The type of a term in a context, ignoring the probe's declared type. */
const typedAlone = (src: string): string => {
  const b = lastOf(src);
  const r = check(b.params, b.term, b.delta);
  return r.ok ? showTerm(r.deriv.type) : `fault: ${r.fault.message}`;
};

const failsWith = (src: string, code: string) =>
  assert.throws(() => parseScroll(PRE + withContext(src)), (e: { code?: string }) => e.code === code, src);

// ---- the four rules ---------------------------------------------------------------------

test('(var) gives a name the type the context has for it', () => {
  assert.equal(typedAlone('x: Nat |- x'), 'Nat');
  assert.deepEqual(rules(treeOf('x: Nat |- x')), ['var']);
});

test('(appl) takes the result of the arrow, and wants the argument to be its domain', () => {
  assert.equal(typedAlone('f: Nat -> Nat, x: Nat |- f x'), 'Nat');
  assert.deepEqual(rules(treeOf('f: Nat -> Nat, x: Nat |- f x')), ['appl', 'var', 'var']);
});

test('(abst) adds the binder to the context and makes an arrow out of what it finds', () => {
  assert.equal(typed('= (x: Nat) => x\n'), 'Nat -> Nat');
  assert.equal(typed('= (x: Nat) => (y: B) => x\n'), 'Nat -> B -> Nat');
  assert.deepEqual(rules(treeOf('= (x: Nat) => x\n')), ['abst', 'var']);
});

test('(const) checks each argument against the param and gives the declared type', () => {
  const src = 'Twice<f: Nat -> Nat, x: Nat>: Nat = f (f x)\n\ny: Nat |- Twice<sc, y>\n';
  assert.equal(typedAlone(src), 'Nat');
  assert.deepEqual(rules(treeOf(src)), ['const', 'const', 'var']);
});

test('an axiom is a constant of its declared type, taking nothing', () => {
  assert.equal(typed('= Nat.zero\n'), 'Nat');
  assert.equal(typed('= sc\n'), 'Nat -> Nat');
  assert.equal(typed('= Nat.succ Nat.zero\n'), 'Nat');
});

// ---- the context ------------------------------------------------------------------------

test('the context grows going under a binder, and nowhere else', () => {
  const root = treeOf('f: Nat -> Nat |- (x: Nat) => f x');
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
  assert.equal(typedAlone('x: Nat -> Nat |- (x: Nat) => x'), 'Nat -> Nat');
  assert.deepEqual(lookup([{ name: 'x', type: N }, { name: 'x', type: arrow(N, N) }], 'x'), arrow(N, N));
  assert.equal(lookup([], 'x'), undefined);
});

// ---- what fails -------------------------------------------------------------------------

test('a term that is not a function cannot be applied', () => {
  assert.match(typedAlone('x: Nat, y: Nat |- x y'), /not a function/);
});

test('an argument of the wrong type is refused', () => {
  assert.match(typedAlone('f: Nat -> Nat, b: B |- f b'), /type B, where an argument of type Nat/);
});

test('an argument of a call is checked against the param it fills', () => {
  assert.match(typedAlone('b: B |- twice<sc, b>'), /where "x" of "twice" is Nat/);
});

test('a definition has to have the type it was declared with', () => {
  const b = lastOf('Bad<f: Nat -> Nat>: Nat = f\n');
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(!r.ok);
  if (r.ok) return;
  assert.match(r.fault.message, /declared Nat, but the term it is defined by has type Nat -> Nat/);
  // The tree is complete; it is only the last comparison that failed, so it is still shown.
  assert.ok(r.deriv);
});

test('a term line outside a definition has nothing to be compared against', () => {
  assert.equal(typed('= (x: Nat) => x\n'), 'Nat -> Nat');
});

test('a definition whose term misses its declared type cannot be called', () => {
  // `Bad` says Nat and its term is a function, so nothing may be built on it. The call is
  // reported where it stands rather than taken on trust.
  const BAD = 'Bad<x: Nat>: Nat = (y: Nat) => x\n\n';
  assert.equal(typed(`${BAD}= Bad<Nat.zero>\n`), 'fault: "Bad" does not have the type it declares, so it has none here');
  // The definition's own block still says what went wrong with the definition itself.
  assert.equal(typed(BAD.trimEnd() + '\n'), 'fault: declared Nat, but the term it is defined by has type Nat -> Nat');
});

test('a faulty definition never unfolds, so nothing it would contribute escapes', () => {
  const BAD = 'Bad<x: Nat>: Nat = (y: Nat) => x\n\n';
  const b = lastTerm(PRE + BAD + '= Bad<Nat.zero>\n');
  assert.equal(reduceOnce(b.term, b.delta), undefined);
});

// ---- the derivation written out ---------------------------------------------------------

const DELTA = (src: string) => lastOf(src).delta;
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
  assert.deepEqual(reasons('f: Nat -> Nat, x: Nat |- f x'), ['ctx', 'appl']);
  // Two variables, two applications, still nothing for the variables.
  assert.deepEqual(reasons('f: Nat -> Nat, x: Nat |- f (f x)'), ['ctx', 'appl', 'appl']);
});

test('the walk is leftmost, so the lines read in the order the term reads', () => {
  // Left is the term before the step; the inner application is settled before the outer.
  // Reasons carry only the type: the left already marks the term.
  assert.deepEqual(written('f: Nat -> Nat, x: Nat |- f (f x)'), [
    'f\\,(f\\,x) | {\\scriptstyle(\\textit{var})}\\;\\;f{:}\\textit{Nat} \\to \\textit{Nat},\\; x{:}\\textit{Nat}',
    'f\\,\\htmlClass{term-focus}{(f\\,x)} | {\\scriptstyle(\\textit{appl})}\\;\\;\\textit{Nat}',
    '\\htmlClass{term-focus}{f\\,(f\\,x)} | {\\scriptstyle(\\textit{appl})}\\;\\;\\textit{Nat}',
  ]);
});

test('a binder gives up its annotation to the context, and the term comes back without it', () => {
  assert.deepEqual(written('= (x: Nat) => x'), [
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
  assert.deepEqual(reasons('= (f: Nat -> Nat) => (x: Nat) => f x'), [
    '-',
    'bind f',
    'bind x',
    'appl',
    'abst',
    'abst',
  ]);
});

test('the opening line is always the written term; free vars fill the right when present', () => {
  const { lines } = traced('f: Nat -> Nat, x: Nat |- f x');
  const [opening] = lines;
  assert.equal(opening.step?.k, 'ctx');
  assert.equal(opening.focus, undefined);
  // A closed term still opens on the term, with an empty right.
  const closed = traced('= (x: Nat) => x').lines[0];
  assert.equal(closed.step, undefined);
  assert.equal(closed.focus, undefined);
  assert.ok(closed.term);
  for (const l of lines) {
    const tex = l.step ? texOfDerived(l.step, l) : '';
    assert.ok(!tex.includes('vdash'), tex);
  }
});

test('a reason names its rule before the one thing it adds', () => {
  const { lines } = traced('f: Nat -> Nat, x: Nat |- f x');
  const tex = texOfDerived(lines[lines.length - 1].step!, lines[lines.length - 1]);
  assert.ok(tex.startsWith('{\\scriptstyle(\\textit{appl})}'), tex);
  assert.equal(tex, '{\\scriptstyle(\\textit{appl})}\\;\\;\\textit{Nat}');
});

test('a bound name arrives in the context with the type it was written with', () => {
  const bind = traced('= (x: Nat) => x').lines[1];
  assert.equal(bind.step?.k, 'bind');
  if (bind.step?.k !== 'bind') return;
  assert.deepEqual(bind.step.param, { name: 'x', type: N });
});

test('a constant of no arguments is a name, in every line, since a name takes no brackets', () => {
  const lines = written('= twice<sc, Nat.zero>');
  for (const line of lines) assert.ok(!line.includes('_{}'), line);
  assert.ok(lines[1].includes('sc}'), lines[1]);
});

test('settling a call contracts it, so the column of terms ends at a normal form', () => {
  const { lines, cut } = traced('x: Nat |- twice<sc, x>');
  assert.equal(cut, false);
  // The line that settles the call still shows the call; the next left is the normal form.
  const settled = lines[lines.length - 2];
  assert.equal(settled.step?.k === 'typed' && settled.step.rule, 'const');
  const done = lines[lines.length - 1];
  assert.equal(texOfTerm(done.term!, 0, done), '\\textbf{sc}\\,(\\textbf{sc}\\,x)');
});

test('a constant met twice gets one line, like a variable, when it does not unfold', () => {
  // `succ` is an axiom, so neither occurrence contracts and the second says nothing new.
  assert.deepEqual(reasons('= Nat.succ (Nat.succ Nat.zero)'), ['-', 'const', 'const', 'appl', 'appl']);
});

test('typing a call and contracting it are one line, the root included', () => {
  // Were the two on separate lines the root would read as though it reduced for no reason.
  const { lines } = traced('= twice<sc, Nat.zero>');
  const settled = lines[lines.length - 2];
  assert.equal(settled.step?.k === 'typed' && settled.step.rule, 'const');
  // Left is still the call; contraction shows up as the next line's normal form.
  assert.ok(texOfTerm(settled.term!, 0, settled).includes('\\textbf{twice}'), texOfTerm(settled.term!, 0, settled));
});

test('a root that contracted gets a closing line, since its rule spoke of the term before', () => {
  const { lines } = traced('= twice<sc, Nat.zero>');
  const close = lines[lines.length - 1];
  // The left carries the normal form; the right is only the type.
  assert.equal(close.step?.k, 'done');
  assert.equal(texOfTerm(close.term!, 0, close), '\\textbf{sc}\\,(\\textbf{sc}\\,\\textbf{zero})');
  assert.equal(close.step && texOfDerived(close.step, close), '\\textit{Nat}');
  // A root that was already normal says it once, with its rule, and stops.
  const normal = traced('x: Nat |- (y: Nat) => twice<sc, x>').lines;
  assert.equal(normal[normal.length - 1].step?.k, 'typed');
});

test('(conv) keeps the path, so a nested abst is not attributed to its body', () => {
  // Without this, a (conv) around the root made every path one index too deep, and (abst)
  // for `X x => x` was printed as though it settled the bare variable `x`.
  const src =
    'List: Type_0 -> Type_0 = (X: Type_0) => X\n\n' +
    'one: Nat\n  = ((X: Type_0) => (x: X) => x) (List Nat) Nat.zero\n';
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
    'x: Nat |- (y: Nat) => twice<sc, x>',
    'f: Nat -> Nat, x: Nat |- f (f x)',
    '= twice<sc, Nat.zero>',
    '= Nat.succ two',
    'x: Nat |- x',
  ]) {
    const { lines } = traced(src);
    const last = lines[lines.length - 1].step;
    assert.ok(last && last.k !== 'bind', `${src} ends on nothing`);
  }
});

test('a constant arriving from an unfolding is settled, having been checked where it was defined', () => {
  // `zero` is never walked over here: it comes in when `two` unfolds. It is still a name.
  const lines = written('= twice<sc, two>');
  assert.ok(!lines[lines.length - 1].includes('zero}_'), lines[lines.length - 1]);
});

// ---- the second order ---------------------------------------------------------------------

const ID = 'id: (X: Type_0) -> X -> X = (X: Type_0) => (x: X) => x\n\n';
/** Universe-polymorphic identity: Nat : Type_0 = Sort_1, so call at level 1. */
const IDU = 'id_u: (X: Sort_u) -> X -> X = (X: Sort_u) => (x: X) => x\n\n';
/** Identity over Prop — impredicative, so it can be applied to its own type. */
const IDP = 'id: (X: Prop) -> X -> X = (X: Prop) => (x: X) => x\n\n';

test('a binder annotated Type_0 abstracts over a type, and (abst) gives it a Pi', () => {
  assert.equal(typed('= (X: Type_0) => (x: X) => x\n'), '(X: Type_0) -> X -> X');
  // The same four rules as before: a type binder is an abstraction like any other.
  assert.deepEqual(rules(treeOf('= (X: Type_0) => (x: X) => x\n')), ['abst', 'abst', 'var']);
});

test('(appl) over a type instantiates the Pi it is applied to', () => {
  assert.equal(typed(`${ID}= id Nat\n`), 'Nat -> Nat');
  assert.equal(typed(`${ID}= id Nat Nat.zero\n`), 'Nat');
  // Impredicative into Prop: a Pi over Prop may be instantiated at a Pi, itself included.
  assert.equal(typed(`${IDP}= id ((X: Prop) -> X -> X) id\n`), '(X: Prop) -> X -> X');
});

test('a Pi wants a type and an arrow wants a term, and neither takes the other', () => {
  assert.equal(typed(`${ID}= id Nat.zero\n`), 'fault: this is a term, where the type Type_0 was wanted');
  assert.equal(
    typedAlone('= Nat.succ Nat\n'),
    'fault: this is a type, where a term of type Nat was wanted',
  );
});

test('a binder over a term is the arrow it was always a way of writing', () => {
  assert.equal(typedAlone('f: (x: Nat) -> B, y: Nat |- f y'), 'B');
  // Which is to say the two are one type, binder and all.
  const b = lastOf('probe<f: (x: Nat) -> B>: Nat = f\n');
  assert.ok(sameTerm(b.params[0].type, arrow(N, base('B'))));
});

test('a Pi is equal up to the name it binds', () => {
  // Declared with one name, defined with another, and the comparison still goes through.
  assert.equal(
    typed('id2: (Y: Type_0) -> Y -> Y = (X: Type_0) => (x: X) => x\n'),
    '(X: Type_0) -> X -> X',
  );
  assert.ok(sameTerm(all('X', arrow(base('X'), base('X'))), all('Y', arrow(base('Y'), base('Y')))));
});

test('a param annotated Type_0 opens a type variable, for the params after it and the term', () => {
  assert.equal(typedAlone('X: Type_0, x: X |- x'), 'X');
  // A constant can take one too, and what is put in reaches its declared type.
  const AP = 'ap<X: Type_0, Y: Type_0, f: X -> Y, x: X>: Y = f x\n\n';
  assert.equal(typed(`${AP}= ap<Nat, Nat, sc, Nat.zero>\n`), 'Nat');
  assert.equal(typedAlone(`${AP}g: Nat -> B, n: Nat |- ap<Nat, B, g, n>`), 'B');
  assert.equal(
    typed(`${AP}= ap<Nat.zero, Nat, sc, Nat.zero>\n`),
    'fault: this has type Nat, where "X" of "ap" is Type_0',
  );
});

test('a type may stand inside a term but not be the whole of one', () => {
  assert.equal(typedAlone('X: Type_0, x: X |- X'), 'fault: this is a type, where a term belongs');
  assert.equal(typed('= Nat\n'), 'fault: this is a type, where a term belongs');
});

test('instantiating substitutes into the annotations the body carries', () => {
  const b = lastOf('= ((X: Type_0) => (x: X) => x) Nat\n');
  const { steps } = { steps: [b.term, reduceOnce(b.term, b.delta)!] };
  assert.equal(texOfTerm(steps[1]), '\\lambda x{:}\\textit{Nat}.x');
});

test('a binder that would catch a type going in is moved aside first', () => {
  // Instantiating the outer binder at `X` would otherwise let the inner one capture it.
  const b = lastOf('X: Type_0 |- ((Y: Type_0) => (X: Type_0) => (f: Y -> X) => f) X');
  const once = reduceOnce(b.term, b.delta)!;
  // The inner binder was `X` too, and `X` is what went in, so it stood aside as `X_1`.
  assert.equal(texOfTerm(once), '\\lambda X_{1}{:}\\mathsf{Type}_{0}.\\lambda f{:}X \\to X_{1}.f');
});

// ---- types depending on types --------------------------------------------------------

const LIST = 'List: Type_0 -> Type_0 = (X: Type_0) => X\n\n';

test('a kind is a type of types, so Type_0 -> Type_0 may be declared and inhabited', () => {
  assert.equal(typed('List: Type_0 -> Type_0 = (X: Type_0) => X\n'), 'Type_0 -> Type_0');
  assert.equal(typed(`${LIST}= List Nat\n`), 'fault: this is a type, where a term belongs');
});

test('(conv) lets a type written as a redex stand where its contractum was wanted', () => {
  // List Nat reduces to Nat, so a term of type Nat has type List Nat too.
  assert.equal(typedAlone(`${LIST}x: List Nat |- x`), 'List Nat');
  // The derived type is still written List Nat; conversion is what lets zero fill it.
  assert.equal(typed(`${LIST}= ((X: Type_0) => (x: X) => x) (List Nat) Nat.zero\n`), 'List Nat');
  assert.equal(
    typed(`${LIST}one: Nat\n  = ((X: Type_0) => (x: X) => x) (List Nat) Nat.zero\n`),
    'Nat',
  );
});

// ---- types depending on terms (the last edge) ----------------------------------------

const VEC = 'Vec: Nat -> Type_0 = (n: Nat) => Nat\n\n';

test('(Type) forms a kind indexed by a term', () => {
  assert.equal(typed('Vec: Nat -> Type_0 = (n: Nat) => Nat\n'), 'Nat -> Type_0');
  assert.equal(typed(`${VEC}= Vec Nat.zero\n`), 'fault: this is a type, where a term belongs');
});

test('a binder over a term may occur in the codomain, which is dependency', () => {
  assert.equal(typed(`${VEC}= (n: Nat) => (x: Vec n) => x\n`), '(n: Nat) -> Vec n -> Vec n');
});

test('applying a dependent function substitutes the argument into the codomain', () => {
  const src =
    VEC +
    'idV: (n: Nat) -> Vec n -> Vec n = (n: Nat) => (x: Vec n) => x\n\n' +
    '= idV Nat.zero Nat.zero\n';
  assert.equal(typed(src), 'Vec Nat.zero');
});

test('(conv) identifies indices that reduce to the same term', () => {
  assert.equal(
    typedAlone(`${VEC}x: Vec (((k: Nat) => k) Nat.zero) |- x`),
    'Vec (((k: Nat) => k) Nat.zero)',
  );
  // Declared at the contractum of the index: conversion has to reduce inside the type.
  assert.equal(
    typed(`${VEC}z: Vec Nat.zero\n  = (x: Vec (((k: Nat) => k) Nat.zero)) => x\n`).startsWith('fault'),
    true,
  );
});

// ---- cumulativity ---------------------------------------------------------------------

test('(cumul) lifts a type along Prop ≤ Type_0 ≤ Type_1 ≤ …', () => {
  // Nat : Type_0 ≤ Type_1, so an identity over Type_1 accepts Nat.
  const ID1 = 'id1: (X: Type_1) -> X -> X = (X: Type_1) => (x: X) => x\n\n';
  assert.equal(typed(`${ID1}= id1 Nat\n`), 'Nat -> Nat');
  assert.deepEqual(rules(treeOf(`${ID1}= id1 Nat\n`)).includes('cumul'), true);
});

test('Prop, Type and Sort cannot be redefined', () => {
  assert.throws(() => parseScroll('Prop: Type_0 = _\n'), (e: { code?: string }) => e.code === 'S041');
  assert.throws(() => parseScroll('Type: Type_1 = _\n'), (e: { code?: string }) => e.code === 'S041');
  assert.throws(() => parseScroll('Sort: Type_1 = _\n'), (e: { code?: string }) => e.code === 'S041');
});

test('Sort_0 is definitionally Prop, and Sort_n+1 is Type_n', () => {
  assert.equal(typed('= (X: Sort_0) => (x: X) => x\n'), '(X: Prop) -> X -> X');
  assert.equal(typed('= (X: Sort_1) => (x: X) => x\n'), '(X: Type_0) -> X -> X');
});

test('universe-polymorphic id takes an explicit level at every call', () => {
  assert.equal(typed(`${IDU}= id_1 Nat Nat.zero\n`), 'Nat');
  assert.equal(typed(`${IDU}= id_1 Nat\n`), 'Nat -> Nat');
  // No inference: omitting levels when the def has them is an error.
  assert.throws(() => parseScroll(`${IDU}= id Nat\n`), (e: { code?: string }) => e.code === 'S029');
  // Wrong level arity.
  assert.throws(() => parseScroll(`${IDU}= id_1,2 Nat\n`), (e: { code?: string }) => e.code === 'S031');
});

test('a level list needs a level, and empty angle brackets are rejected', () => {
  assert.throws(() => parseScroll('= (X: Type_) => X\n'), (e: { code?: string }) => e.code === 'S034');
  assert.throws(() => parseScroll('id_u<>: Nat = _\n'), (e: { code?: string }) => e.code === 'S032');
});

test('leading zeros on level numerals are ignored', () => {
  assert.equal(typed('= (X: Type_01) => (x: X) => x\n'), '(X: Type_1) -> X -> X');
  assert.equal(typed('= (X: Sort_00) => (x: X) => x\n'), '(X: Prop) -> X -> X');
});

// ---- inductives -------------------------------------------------------------------------

const NAT = 'Nat: Type_0\n  zero: Nat = _\n  succ: Nat -> Nat = _\n\n';
const typedNat = (src: string) => {
  const b = lastTerm(NAT + src);
  const r = check(b.params, b.term, b.delta, b.expect);
  return r.ok ? showTerm(r.deriv.type) : `fault: ${r.fault.message}`;
};

test('an inductive registers a type former, constructors, and a recursor under Name.rec', () => {
  const doc = parseScroll(NAT);
  assert.equal(doc.blocks[0].kind, 'inductive');
  // Bare Nat is a type; Nat.rec is the recursor as a function (motive, methods, major).
  assert.equal(typedNat('= (x: Nat) => x\n'), 'Nat -> Nat');
  assert.match(typedNat('= Nat.rec\n'), /Sort_v/);
  assert.equal(typedNat('= Nat.zero\n'), 'Nat');
  assert.equal(typedNat('= Nat.succ Nat.zero\n'), 'Nat');
});

test('ι reduces the recursor at a constructor, called as a member of its receiver', () => {
  const rec = (target: string) =>
    `${target}.rec<Nat => Nat, Nat.zero, (n: Nat) => (ih: Nat) => Nat.succ ih>`;
  const zero = lastTerm(`${NAT}= ${rec('Nat.zero')}\n`);
  const succ = lastTerm(`${NAT}= ${rec('(Nat.succ Nat.zero)')}\n`);
  // The derived type is motive applied to the target; weak-head brings it to Nat.
  for (const t of [zero, succ]) {
    const r = check(t.params, t.term, t.delta, t.expect);
    assert.ok(r.ok, r.ok ? '' : r.fault.message);
    assert.equal(showTerm(weak(r.deriv.type, t.delta)), 'Nat');
  }
  assert.equal(showTerm(reduceOnce(zero.term, zero.delta)!), 'Nat.zero');
  // ι yields method_succ applied to n and the IH; beta then gives Nat.succ n.
  assert.equal(showTerm(normalForm(succ.term, succ.delta).term), 'Nat.succ Nat.zero');

  // The receiver is the major premise, the recursor's params being read off its type; a
  // bracketed receiver is the same term.
  const bracketed = lastTerm(`${NAT}= ${rec('((Nat.succ Nat.zero))')}\n`);
  assert.ok(sameTerm(bracketed.term, succ.term));
  assert.equal(
    showTerm(succ.term),
    '(Nat.succ Nat.zero).rec<Nat => Nat, Nat.zero, (n: Nat) => (ih: Nat) => Nat.succ ih>',
  );
  const viaVar = lastTerm(`${NAT}= (n: Nat) => ${rec('n')}\n`);
  assert.equal(
    showTerm(viaVar.term),
    '(n: Nat) => n.rec<Nat => Nat, Nat.zero, (n: Nat) => (ih: Nat) => Nat.succ ih>',
  );
  // The recursor may be named as a constant; its <…> is motive, methods, then the major premise.
  assert.equal(
    typedNat('= Nat.rec<Nat => Nat, Nat.zero, (n: Nat) => (ih: Nat) => Nat.succ ih, Nat.zero>\n'),
    '(Nat => Nat) Nat.zero',
  );
  failsWith(`${NAT}= Nat.rec<Nat.zero>\n`, E.BAD_ARITY);
  // On a receiver, its tuple is the motive and the methods, and it has to touch the name.
  failsWith(`${NAT}= Nat.zero.rec\n`, E.CALL_NEEDS_ARGS);
  failsWith(`${NAT}= Nat.zero.rec<Nat => Nat>\n`, E.BAD_ARITY);
});

test('List with a parameter is a non-indexed family', () => {
  const list =
    'List<A: Type_0>: Type_0\n  nil: List<A> = _\n  cons: A -> List<A> -> List<A> = _\n\n';
  assert.equal(typedNat(`${list}= List.nil<Nat>\n`), 'List<Nat>');
  assert.equal(typedNat(`${list}= List.cons<Nat> Nat.zero List.nil<Nat>\n`), 'List<Nat>');
  const b = lastTerm(
    NAT +
      list +
      `= List.nil<Nat>.rec<(xs: List<Nat>) => Nat, Nat.zero, ` +
      `(h: Nat) => (t: List<Nat>) => (ih: Nat) => Nat.succ ih>\n`,
  );
  assert.equal(showTerm(reduceOnce(b.term, b.delta)!), 'Nat.zero');
});

// ---- indexed families, validity, Prop ---------------------------------------------------

const LISTI =
  'List<A: Type_0>: Type_0\n  nil: List<A> = _\n  cons: A -> List<A> -> List<A> = _\n\n';
const VECI =
  'Vec_u<A: Type_u>: Nat -> Type_u\n' +
  '  nil: Vec_u<A, Nat.zero> = _\n' +
  '  cons: A -> (n: Nat) -> Vec_u<A, n> -> Vec_u<A, Nat.succ n> = _\n\n';
const EQ = 'Eq_u<A: Sort_u, a: A>: A -> Prop\n  refl: Eq_u<A, a, a> = _\n\n';
const TRUE = 'Top: Prop\n  intro: Top = _\n\n';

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

test('the type former is a constant of its own, under $I, apart from the recursor under I.rec', () => {
  const { delta } = lastTerm(`${PRE}${VECI}= Vec.nil_0<Nat>\n`);
  assert.equal(showTerm(delta.$Vec.type), 'Type_u -> Nat -> Type_u');
  assert.deepEqual(delta.$Vec.levels, ['u']);
  assert.deepEqual(delta.$Vec.params, []);
  assert.equal(delta.$Vec.body, undefined);
  assert.equal(delta['Vec.rec'], undefined, 'the recursor is not reached unless called');
});

test('an indexed family types its constructors at the indices they build', () => {
  assert.equal(typed(`${VECI}= Vec.nil_0<Nat>\n`), 'Vec_0<Nat, Nat.zero>');
  assert.equal(
    typed(`${VECI}= Vec.cons_0<Nat> Nat.zero Nat.zero Vec.nil_0<Nat>\n`),
    'Vec_0<Nat, Nat.succ Nat.zero>',
  );
  // The index is checked: a vector of length zero is not one of length one.
  assert.match(
    typed(`${VECI}= Vec.cons_0<Nat> Nat.zero (Nat.succ Nat.zero) Vec.nil_0<Nat>\n`),
    /^fault: this has type Vec_0<Nat, Nat\.zero>, where an argument of type Vec_0<Nat, Nat\.succ Nat\.zero>/,
  );
  // Params may depend on earlier ones, so an index can be a variable.
  assert.equal(typedAlone(`${VECI}n: Nat, xs: Vec_0<Nat, n> |- xs`), 'Vec_0<Nat, n>');
});

test('a recursor takes params, indices, the major premise, the motive and the methods, in that order', () => {
  assert.equal(
    recursorType('', 'Nat'),
    '(x: Nat) -> (m: Nat -> Sort_v) -> m Nat.zero -> ((a: Nat) -> m a -> m (Nat.succ a)) -> m x',
  );
  assert.equal(
    recursorType(LISTI, 'List'),
    '(A: Type_0) -> (x: List<A>) -> (m: List<A> -> Sort_v) -> m List.nil<A> -> ' +
      '((a: A) -> (a1: List<A>) -> m a1 -> m (List.cons<A> a a1)) -> m x',
  );
  assert.equal(
    recursorType(VECI, 'Vec'),
    '(A: Type_u) -> (i: Nat) -> (x: Vec_u<A, i>) -> (m: (i: Nat) -> Vec_u<A, i> -> Sort_v) -> ' +
      'm Nat.zero Vec.nil_u<A> -> ' +
      '((a: A) -> (n: Nat) -> (a1: Vec_u<A, n>) -> m n a1 -> m (Nat.succ n) (Vec.cons_u<A> a n a1)) -> ' +
      'm i x',
  );
  assert.deepEqual(inductiveOf(VECI, 'Vec').recursor.levels, ['u', 'v']);
});

test('the names a recursor invents are fresh for everything written beside them', () => {
  // A param called `m`, a field called `x`, a field called `ihx`, and a dead binder whose
  // usual name `a` is a param: none of them may be captured.
  const W = 'W<m: Type_0>: Type_0\n  mk: (x: m) -> (ihx: W<m>) -> W<m> = _\n\n';
  const P = 'P<a: Type_0>: Type_0\n  mk: a -> P<a> = _\n\n';
  const out = recursorType(W, 'W');
  assert.match(out, /^\(m: Type_0\) -> \(x1: W<m>\) -> \(m1: W<m> -> Sort_v\)/);
  assert.match(recursorType(P, 'P'), /^\(a: Type_0\) -> \(x: P<a>\) -> \(m: P<a> -> Sort_v\)/);
  // And ι still finds the right field under the fresh names.
  const b = lastTerm(
    `${PRE}${W}= (w: W<Nat>) => (W.mk<Nat> Nat.zero w).rec<(y: W<Nat>) => Nat, ` +
      `(x: Nat) => (y: W<Nat>) => (ih: Nat) => x>\n`,
  );
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
});

test('ι on an indexed family builds each hypothesis at the indices of its field', () => {
  // The receiver's type gives the family's level, the param `A` and the index; the tuple is
  // the motive and the methods, and the motive's own level is the one in <…>.
  const len = (_n: string, xs: string) =>
    `(${xs}).rec<(k: Nat) => (ys: Vec_0<Nat, k>) => Nat, Nat.zero, ` +
    `(a: Nat) => (k: Nat) => (ys: Vec_0<Nat, k>) => (ih: Nat) => Nat.succ ih>`;
  const nil = lastTerm(`${PRE}${VECI}= ${len('Nat.zero', 'Vec.nil_0<Nat>')}\n`);
  assert.equal(showTerm(reduceOnce(nil.term, nil.delta)!), 'Nat.zero');

  const cons = lastTerm(
    `${PRE}${VECI}= ${len('Nat.succ Nat.zero', 'Vec.cons_0<Nat> Nat.zero Nat.zero Vec.nil_0<Nat>')}\n`,
  );
  assert.equal(showTerm(normalForm(cons.term, cons.delta).term), 'Nat.succ Nat.zero');
  const r = check(cons.params, cons.term, cons.delta, cons.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
  assert.equal(showTerm(weak(r.deriv.type, cons.delta)), 'Nat');
});

test('a former takes its levels at every use site, explicitly, with the arity it declared', () => {
  failsWith(`${VECI}= (x: Vec Nat Nat.zero) => x\n`, E.BAD_ARITY);
  failsWith(`${VECI}= (x: Vec_0,1<Nat, Nat.zero>) => x\n`, E.BAD_ARITY);
  failsWith('= (x: Nat_0) => x\n', E.BAD_ARITY);
  // A family with levels has nowhere to write them when spelt bare.
  failsWith(`${VECI}= (x: Vec) => x\n`, E.BAD_ARITY);
  failsWith('= (x: Nope) => x\n', E.UNKNOWN_TYPE);
});

test('a family is written by its name, called with its levels, params and indices', () => {
  assert.equal(typed('= (x: Nat) => x\n'), 'Nat -> Nat');
  assert.equal(typed(`${LISTI}= (x: List<Nat>) => x\n`), 'List<Nat> -> List<Nat>');
});

test('a constructor has to build its own family at its own levels and params (S042)', () => {
  failsWith('Bad: Type_0\n  mk: Nat = _\n', E.BAD_CTOR_RESULT);
  failsWith('Bad: Type_0\n  mk: Bad -> Type_0 = _\n', E.BAD_CTOR_RESULT);
  failsWith('L<A: Type_0>: Type_0\n  nil: L<B> = _\n', E.BAD_CTOR_RESULT);
  failsWith('P_u,v: Type_0\n  mk: P_v,u = _\n', E.BAD_CTOR_RESULT);
});

test('non-strictly-positive occurrences of the family are refused (S043)', () => {
  // Negative (in a domain), nested inside another type, and occurring in a domain of a branching field.
  failsWith('Bad: Type_0\n  mk: (Bad -> Nat) -> Bad = _\n', E.BAD_RECURSIVE_OCCURRENCE);
  failsWith('Bad2: Type_0\n  mk: (Bad2 -> Bad2) -> Bad2 = _\n', E.BAD_RECURSIVE_OCCURRENCE);
  failsWith(`${LISTI}R: Type_0\n  mk: List<R> -> R = _\n`, E.BAD_RECURSIVE_OCCURRENCE);
});

test('strictly positive arrow-recursive fields (W-types / PSet) elaborate and ι-reduce', () => {
  const PSET = 'PSet_u: Type_u+1\n  mk: (a: Type_u) -> (a -> PSet_u) -> PSet_u = _\n\n';
  assert.equal(
    recursorType(PSET, 'PSet'),
    '(x1: PSet_u) -> (m: PSet_u -> Sort_v) -> ' +
      '((a: Type_u) -> (a1: a -> PSet_u) -> ((x: a) -> m (a1 x)) -> m (PSet.mk_u a a1)) -> m x1',
  );
  // Build a Nat-branching tree and ι-reduce its recursor: IH is `(x: Nat) => Tree.rec<…, f x>`.
  const TREE =
    'Tree: Type_0\n' +
    '  leaf: Tree = _\n' +
    '  node: (Nat -> Tree) -> Tree = _\n\n';
  const depthZero =
    `${PRE}${TREE}= (Tree.node ((n: Nat) => Tree.leaf)).rec<Tree => Nat, Nat.zero, ` +
    '(f: Nat -> Tree) => (ih: Nat -> Nat) => Nat.succ (ih Nat.zero)>\n';
  const b = lastTerm(depthZero);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
  assert.equal(showTerm(normalForm(b.term, b.delta).term), 'Nat.succ Nat.zero');
});

test('no field may live in a universe above its family (S044)', () => {
  failsWith('U: Type_0\n  mk: Type_0 -> U = _\n', E.CTOR_UNIVERSE);
  // A possibly-Prop `Sort_u` is still checked.
  failsWith('Big_u: Sort_u\n  mk: Type_0 -> Big_u = _\n', E.CTOR_UNIVERSE);
  // Exactly Prop is impredicative, so a large field is fine there.
  assert.ok(parseScroll('Ex: Prop\n  intro: (X: Type_0) -> X -> Ex = _\n'));
  // At or below the family's own universe is fine, parameters included.
  assert.ok(inductiveOf(VECI, 'Vec'));
});

test('a Prop family with one constructor and no data eliminates into any sort, as Lean does', () => {
  // Top has one constructor with no fields, so its recursor takes a motive level of its own.
  assert.equal(typed(`${TRUE}= Top.intro\n`), 'Top');
  assert.equal(recursorType(TRUE, 'Top'), '(x: Top) -> (m: Top -> Sort_v) -> m Top.intro -> m x');
  assert.deepEqual(inductiveOf(TRUE, 'Top').recursor.levels, ['v']);
  // Eq is the same: its one constructor has no fields, so transport into Type works.
  assert.equal(
    recursorType(EQ, 'Eq'),
    '(A: Sort_u) -> (a: A) -> (i: A) -> (x: Eq_u<A, a, i>) -> (m: (i: A) -> Eq_u<A, a, i> -> Sort_v) -> ' +
      'm a Eq.refl_u<A, a> -> m i x',
  );
  assert.deepEqual(inductiveOf(EQ, 'Eq').recursor.levels, ['u', 'v']);
  // A family that may be Prop (`Sort_u`) with a field that is data is still Prop-only.
  assert.deepEqual(inductiveOf('Box_u<A: Sort_u>: Sort_u\n  mk: A -> Box_u<A> = _\n', 'Box').recursor.levels, ['u']);
});

test('a Prop family with no constructors eliminates into any sort', () => {
  const src = 'Bot: Prop\n  _\n\n';
  assert.equal(recursorType(src, 'Bot'), '(x: Bot) -> (m: Bot -> Sort_v) -> m x');
  assert.equal(typed(`${src}= (x: Bot) => x.rec<Bot => Nat>\n`), '(x: Bot) -> (Bot => Nat) x');
});

test('a Prop family with a constructor whose field is data is Prop-only, and so is one with two', () => {
  // Exists: the witness is data that the result does not fix, so it cannot be read out.
  const EX = 'Ex<a: Type_0, p: a -> Prop>: Prop\n  intro: (w: a) -> p w -> Ex<a, p> = _\n\n';
  assert.deepEqual(inductiveOf(EX, 'Ex').recursor.levels, []);
  assert.match(
    typed(`${TRUE}${EX}= (x: Ex<Nat, (n: Nat) => Top>) => x.rec<Ex<Nat, (n: Nat) => Top> => Nat, (w: Nat) => (h: Top) => w>\n`),
    /where "m" of "Ex.rec" is/,
  );
  // Or has two constructors, so it stays Prop-only even though each field is a proof.
  const OR = 'Or<a: Prop, b: Prop>: Prop\n  inl: a -> Or<a, b> = _\n  inr: b -> Or<a, b> = _\n\n';
  assert.deepEqual(inductiveOf(OR, 'Or').recursor.levels, []);
  assert.equal(
    recursorType(OR, 'Or'),
    '(a: Prop) -> (b: Prop) -> (x: Or<a, b>) -> (m: Or<a, b> -> Prop) -> ' +
      '((a1: a) -> m (Or.inl<a, b> a1)) -> ((a1: b) -> m (Or.inr<a, b> a1)) -> m x',
  );
});

test('a Prop family with one constructor whose fields are proofs eliminates into any sort', () => {
  const AND = 'And<a: Prop, b: Prop>: Prop\n  intro: a -> b -> And<a, b> = _\n\n';
  assert.deepEqual(inductiveOf(AND, 'And').recursor.levels, ['v']);
  // A field that is a proof of a proposition is a proof, even when it is a Π over data.
  const ALL = 'Every<p: Nat -> Prop>: Prop\n  intro: ((n: Nat) -> p n) -> Every<p> = _\n\n';
  assert.deepEqual(inductiveOf(ALL, 'Every').recursor.levels, ['v']);
});

test('a Prop family with one constructor eliminates into any sort when its data is fixed by its indices', () => {
  // The index is the field, so a proof of Fix<n, m> reveals nothing that the type does not say.
  const FIX = 'Fix<n: Nat>: Nat -> Prop\n  mk: (m: Nat) -> Fix<n, m> = _\n\n';
  assert.deepEqual(inductiveOf(FIX, 'Fix').recursor.levels, ['v']);
});

test('eliminating a Prop family into Type is refused unless it is a subsingleton', () => {
  const OR = 'Or<a: Prop, b: Prop>: Prop\n  inl: a -> Or<a, b> = _\n  inr: b -> Or<a, b> = _\n\n';
  assert.match(
    typed(`${TRUE}${OR}= (x: Or<Top, Top>) => x.rec<Or<Top, Top> => Nat, (a1: Top) => Nat.zero, (a2: Top) => Nat.zero>\n`),
    /where "m" of "Or.rec" is/,
  );
  assert.match(
    typed(`${TRUE}= Top.intro.rec<Top => Nat, Nat.zero>\n`),
    /\(Top => Nat\) Top\.intro/,
  );
});

test('the Prop recursor transports along an equation, and reduces at refl', () => {
  const src =
    `${PRE}${EQ}P: Nat -> Prop = _\n\nh: P Nat.zero = _\n\n` +
    '= Eq.refl_1<Nat, Nat.zero>.rec<(i: Nat) => (e: Eq_1<Nat, Nat.zero, i>) => P i, h>\n';
  const b = lastTerm(src);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
  assert.equal(showTerm(weak(r.deriv.type, b.delta)), 'P Nat.zero');
  assert.equal(showTerm(normalForm(b.term, b.delta).term), 'h');
});

test('(cumul) keeps the path in trace, so nested steps do not shift', () => {
  const ID1 = 'id1: (X: Type_1) -> X -> X = (X: Type_1) => (x: X) => x\n\n';
  const { lines } = traced(`${ID1}= id1 Nat Nat.zero`);
  const cumul = lines.find((l) => l.step?.k === 'typed' && l.step.rule === 'cumul');
  assert.equal(cumul, undefined); // Nat stands above the term level, so its cumul stays out of the term trace
  // A root-level cumulativity (e.g. a type-level term) must not shift inner paths.
  const src = 'lift: Type_1 = Nat -> Nat\n';
  const b = lastTerm(`${PRE}${src}`);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok);
  assert.equal(r.deriv.rule, 'cumul');
  const tr = trace(r.deriv, b.delta);
  const last = tr.lines[tr.lines.length - 1];
  assert.equal(last.step?.k, 'typed');
  if (last.step?.k === 'typed') assert.deepEqual(last.step.path, []);
});

// ---- short constructor names and members ----------------------------------------------------

test('a constructor may be written by its short name, in the body and outside it', () => {
  assert.equal(typedNat('= Nat.succ Nat.zero\n'), 'Nat');
  // Outside the body the short name works while one family has it, and is ambiguous after.
  assert.equal(typedNat('= succ zero\n'), 'Nat');
  failsWith('Nat2: Type_0\n  zero: Nat2 = _\n\n= zero\n', E.AMBIGUOUS_CONSTRUCTOR);
  assert.equal(typed('Nat2: Type_0\n  zero: Nat2 = _\n\n= Nat2.zero\n'), 'Nat2');
  failsWith('Nat: Type_0\n  zero: Nat = _\n  zero: Nat = _\n', E.BAD_DEFINITION);
  // `rec` is the recursor, so no constructor or member may take it.
  failsWith('Nat: Type_0\n  rec: Nat = _\n', E.RESERVED_NAME);
});

test('a constructor is applied like a function, taking the levels and params of its family first', () => {
  assert.equal(typed('= succ (succ zero)\n'), 'Nat');
  // With no levels and no params of its family a constructor is a term on its own.
  assert.equal(typed('= Nat.zero\n'), 'Nat');
  assert.equal(typed('= Nat.succ Nat.zero\n'), 'Nat');
  // With some, it has to be given them: they are in the call, and the fields follow side by side.
  failsWith(`${LISTI}= List.nil\n`, E.CALL_NEEDS_ARGS);
  failsWith(`${VECI}= Vec.nil\n`, E.CALL_NEEDS_ARGS);
  failsWith('= Nat.zero<Nat>\n', E.BAD_ARITY);
  failsWith('= Nat.zero_0\n', E.BAD_ARITY);
  // Nothing else takes levels or <…>: a function is applied side by side.
  failsWith('= sc<zero>\n', E.BAD_ARITY);
  failsWith('= sc_0\n', E.BAD_ARITY);
  // Too many fields is a type error, and too few leaves a function.
  assert.equal(typed('= succ\n'), 'Nat -> Nat');
  const over = lastTerm(`${PRE}= succ zero zero\n`);
  assert.equal(check(over.params, over.term, over.delta).ok, false);
  // A lambda takes its argument side by side.
  assert.equal(typed('= ((x: Nat) => succ x) zero\n'), 'Nat');
  assert.equal(showTerm(lastOf('= succ (succ zero)').term), 'Nat.succ (Nat.succ Nat.zero)');
});

test('a constructor or a member may own a body of prose and one term line', () => {
  const SRC =
    'Nat: Type_0\n' +
    '  zero\n' +
    '    The first one.\n' +
    '    = _\n' +
    '  succ: Nat -> Nat\n' +
    '    = _\n' +
    '  double: Nat -> Nat\n' +
    '    Twice the receiver.\n' +
    '    = (x: Nat) => x.rec<Nat => Nat, zero, (k: Nat) => (ih: Nat) => succ (succ ih)>\n\n';
  const OK = SRC.replace('  zero\n', '  zero: Nat\n');
  const doc = parseScroll(PRE + OK);
  assert.equal(doc.blocks[doc.blocks.length - 1].kind, 'inductive');
  assert.equal(typed(`${OK}= (succ zero).double\n`), 'Nat');
  const t = lastTerm(`${OK}= (succ zero).double\n`);
  assert.equal(showTerm(normalForm(t.term, t.delta).term), 'Nat.succ (Nat.succ Nat.zero)');
  // No term line, two, or a definition in the body, is refused.
  failsWith('Nat: Type_0\n  zero: Nat\n    The first one.\n  succ: Nat -> Nat = _\n', E.BAD_DEFINITION);
  failsWith('Nat: Type_0\n  zero: Nat\n    = _\n    = _\n  succ: Nat -> Nat = _\n', E.TOO_MANY_TERMS);
  failsWith('Nat: Type_0\n  zero: Nat\n    a: Nat = _\n    = _\n', E.BAD_DEFINITION);
  // `= _` in a body is a constructor and a term is a member, as on the head.
  assert.equal(inductiveOf(OK, 'Nat').ctors.length, 2);
});

const NATM =
  'Nat: Type_0\n' +
  '  zero: Nat = _\n' +
  '  succ: Nat -> Nat = _\n' +
  '  add: Nat -> Nat -> Nat = (x: Nat) => (y: Nat) => x.rec<Nat => Nat, y, (k: Nat) => (ih: Nat) => succ ih>\n\n';

test('a member takes the family first, and is called as `x.add y`', () => {
  assert.equal(typed(`${NATM}= Nat.zero.add Nat.zero\n`), 'Nat');
  // The constant names the function; applying it is the same as a member call on the first arg.
  assert.equal(typed(`${NATM}= Nat.add\n`), 'Nat -> Nat -> Nat');
  assert.equal(typed(`${NATM}= Nat.add Nat.zero Nat.zero\n`), 'Nat');
  assert.equal(typed(`${NATM}= Nat.zero.add\n`), 'Nat -> Nat');
  // Its <…> holds only the params of its own, of which this one has none.
  failsWith(`${NATM}= Nat.zero.add<Nat.zero>\n`, E.BAD_ARITY);
  failsWith(`${NATM}= Nat.zero.add_0\n`, E.BAD_ARITY);
  // The member call is the same term, with the receiver last among the member's own params.
  const a = lastTerm(`${NATM}= Nat.zero.add (Nat.succ Nat.zero)\n`);
  assert.equal(showTerm(a.term), 'Nat.zero.add (Nat.succ Nat.zero)');
  const b = lastTerm(`${NATM}= (a: Nat) => (b: Nat) => a.add b\n`);
  assert.equal(showTerm(b.term), '(a: Nat) => (b: Nat) => a.add b');
  assert.ok(check(b.params, b.term, b.delta, b.expect).ok);
  // It reduces through the recursor, and calls chain, with the type read off each result.
  const c = lastTerm(`${NATM}= (Nat.zero.add Nat.zero).add Nat.zero\n`);
  assert.equal(showTerm(normalForm(c.term, c.delta).term), 'Nat.zero');
  // So do params of the constant, and a constructor is a member to call too.
  const d = lastTerm(`${NATM}probe<n: Nat>: Nat = n.succ.add n\n`);
  assert.ok(check(d.params, d.term, d.delta).ok);
  assert.equal(showTerm(d.term), '(Nat.succ n).add n');
  // A short member name is the alias for the full one inside the body, after it.
  const e = lastTerm(
    `${NATM.replace(/\n\n$/, '\n')}  double: Nat -> Nat = (x: Nat) => x.add x\n\n= Nat.zero.double\n`,
  );
  assert.equal(showTerm(normalForm(e.term, e.delta).term), 'Nat.zero');
});

test("a member call needs the receiver's type to be known, and a member to exist", () => {
  failsWith(`${NATM}= ((x: Nat) => x).add Nat.zero\n`, E.NO_MEMBER);
  failsWith(`${NATM}n: Nat |- n.mul n\n`, E.NO_MEMBER);
  failsWith(`${NATM}= Nat.zero.nothing\n`, E.NO_MEMBER);
  // The dot must touch both sides, otherwise it is not a member call.
  failsWith(`${NATM}n: Nat |- n .add n\n`, E.NOT_A_TERM);
});

test('a member has to take its family as its first param, and an axiom has to build it', () => {
  failsWith('Nat: Type_0\n  zero: Nat = _\n  f: Type_0 = Nat\n', E.BAD_DEFINITION);
  // A member may declare levels of its own, but may not repeat one of the family's.
  failsWith('L_u: Type_u\n  zero: L_u = _\n  f_u: L_u -> L_u = (x: L_u) => x\n', E.DUPLICATE_PARAM);
  // An axiom that does not build the family is a constructor that does not, and is refused.
  failsWith('Z: Type_0\n  bad: Nat = _\n', E.BAD_CTOR_RESULT);
});

test('a body holds nested definitions in a constant or inductive, not in a member', () => {
  // A constant may hold nested definitions beside its term.
  assert.equal(typed('G: Nat\n  b: Nat = Nat.zero\n  = b\n'), 'Nat');
  // A member's body is still prose and one term line, with no definitions in it.
  failsWith('Nat: Type_0\n  zero: Nat = _\n  f: Nat -> Nat\n    more: Nat = _\n    = (x: Nat) => x\n', E.BAD_DEFINITION);
  failsWith('Nat: Type_0\n  zero: Nat = _\n  f: Nat -> Nat\n    = (x: Nat) => x\n    g: Nat = _\n', E.BAD_DEFINITION);
  // A member with "=" on the head may own prose, but not a nested definition.
  failsWith('Nat: Type_0\n  zero: Nat = _\n  f: Nat -> Nat = (x: Nat) => x\n    g: Nat = _\n', E.BAD_DEFINITION);
});

test('members of a family with parameters and levels carry them, supplied by the receiver', () => {
  const L =
    'L_u<A: Type_u>: Type_u+1\n' +
    '  nil: L_u<A> = _\n' +
    '  cons: A -> L_u<A> -> L_u<A> = _\n' +
    '  me: L_u<A> -> L_u<A> = (x: L_u<A>) => x\n\n';
  const t = lastTerm(`${L}probe<X: Type_0, xs: L_0<X>>: L_0<X> = xs.me\n`);
  assert.equal(showTerm(t.term), 'xs.me');
  assert.ok(check(t.params, t.term, t.delta).ok);
  assert.equal(typed(`${L}= (X: Type_0) => (xs: L_0<X>) => xs.me\n`), '(X: Type_0) -> L_0<X> -> L_0<X>');
});

test('a member may take params of its own, which are in its <…> and come before the receiver', () => {
  const T =
    'Nat: Type_0\n' +
    '  zero: Nat = _\n' +
    '  const<k: Nat>: Nat -> Nat = (x: Nat) => k\n\n';
  const t = lastTerm(`${T}= Nat.zero.const<Nat.zero>\n`);
  assert.equal(showTerm(t.term), 'Nat.zero.const<Nat.zero>');
  assert.ok(check(t.params, t.term, t.delta).ok);
  assert.equal(showTerm(normalForm(t.term, t.delta).term), 'Nat.zero');
  failsWith(`${T}= Nat.zero.const\n`, E.CALL_NEEDS_ARGS);
  // One more argument than the member's own is applied to what it returns.
  const u = lastTerm(`${T}= Nat.zero.const<Nat.zero> Nat.zero\n`);
  assert.equal(check(u.params, u.term, u.delta).ok, false);
});

test('a member may declare levels and params of its own, after those of its family', () => {
  const T =
    'Nat: Type_0\n' +
    '  zero = _\n' +
    '  keep_v<A: Type_v>: Nat -> A -> A = (x: Nat) => (a: A) => a\n\n';
  const t = lastTerm(`${T}= Nat.zero.keep_0<Nat> Nat.zero\n`);
  assert.equal(showTerm(t.term), 'Nat.zero.keep_0<Nat> Nat.zero');
  assert.ok(check(t.params, t.term, t.delta).ok);
  assert.equal(showTerm(normalForm(t.term, t.delta).term), 'Nat.zero');
  // The levels it declares are the ones it is given, and the receiver gives none of its own.
  failsWith(`${T}= Nat.zero.keep<Nat> Nat.zero\n`, E.BAD_ARITY);
  failsWith(`${T}= Nat.zero.keep_0,1<Nat> Nat.zero\n`, E.BAD_ARITY);
});

test('an inductive with no constructors may still have members, and a recursor to eliminate it', () => {
  const src =
    'Empty: Type_0\n' +
    '  absurd: Empty -> Nat = (e: Empty) => e.rec<Empty => Nat>\n\n';
  const doc = parseScroll(PRE + src);
  assert.equal(doc.blocks[doc.blocks.length - 1].kind, 'inductive');
  assert.equal(typed(`${src}= (e: Empty) => e.absurd\n`), 'Empty -> Nat');
});

test('an equals with a blank rhs is an axiom, written inline, and `rec` is reserved for recursors', () => {
  assert.equal(typed('axiom: Nat = _\n\n= axiom\n'), 'Nat');
  failsWith('rec: Nat = _\n', E.RESERVED_NAME);
});

test('a definition may take its params on its head, and its term inline', () => {
  assert.equal(typed('Id<x: Nat>: Nat = x\n\n= Id<Nat.zero>\n'), 'Nat');
  assert.equal(typed('Const<x: Nat, y: Nat>: Nat = x\n\n= Const<Nat.zero, Nat.zero>\n'), 'Nat');
  failsWith('Twice<x: Nat>: Nat\n  = x\n  = x\n', E.TOO_MANY_TERMS);
});

test('a type is not defined in terms of itself', () => {
  failsWith('T: Type_0 = T\n', E.FREE_VARIABLE);
});

// ---- type families from definitions, and bracketed Π annotations ------------------------------

const PSETI =
  'PSet_u: Type_u+1\n  mk: (a: Type_u) -> (a -> PSet_u) -> PSet_u = _\n\n' +
  'PSetIdx_u: PSet_u -> Type_u\n' +
  '  = (x: PSet_u) => x.rec<(s: PSet_u) => Type_u, (a: Type_u) => (f: a -> PSet_u) => (ih: a -> Type_u) => a>\n\n';

test('a definition of a kind, with levels, is a type family once called', () => {
  // `PSetIdx_u x` stands where a type does, so it may sit in an annotation.
  const src =
    `${PSETI}PSetElem_u: (x: PSet_u) -> PSetIdx_u x -> PSet_u\n` +
    '  = (x: PSet_u) => x.rec<(s: PSet_u) => PSetIdx_u s -> PSet_u, ' +
    '(a: Type_u) => (f: a -> PSet_u) => (ih: (y: a) -> PSetIdx_u (f y) -> PSet_u) => f>\n\n' +
    '= PSetElem_0\n';
  assert.equal(typed(src), '(x: PSet_0) -> PSetIdx_0 x -> PSet_0');
  // Used inside a binder's annotation it is a type too, and the body after it is the body.
  assert.ok(lastTerm(`${PSETI}= (x: PSet_0) => (y: PSetIdx_0 x) => y\n`));
});

test('a bracketed Π in an annotation is whole, so the body after it is not an argument', () => {
  const t = lastTerm(`${PRE}= (f: Nat -> Nat) => f\n`);
  assert.equal(showTerm(t.term), '(f: Nat -> Nat) => f');
  const u = lastTerm(`${PRE}= (f: (n: Nat) -> Nat) => f\n`);
  assert.ok(check(u.params, u.term, u.delta, u.expect).ok);
});

test('a type former is called with its levels and arguments in one <…>, and applied by a space', () => {
  const t = lastTerm(`${PRE}${VECI}= (xs: Vec_0<Nat, Nat.zero>) => xs\n`);
  assert.equal(showTerm(t.term), '(xs: Vec_0<Nat, Nat.zero>) => xs');
  // Levels and params in <…>, the index applied beside it: the same former either way.
  const u = lastTerm(`${PRE}${VECI}= (xs: Vec_0<Nat> Nat.zero) => xs\n`);
  assert.ok(sameTerm(t.term, u.term));
});

// ---- inductive shorthands, the generic product, and the status the page shows -------------------

test('a product over two universes passes, whose field levels are below max(u, v)', () => {
  const PROD =
    'Pair_u,v<a: Type_u, b: Type_v>: Type_max<u,v>\n  pair: a -> b -> Pair_u,v<a, b> = _\n\n';
  assert.ok(inductiveOf(PROD, 'Pair'));
  assert.equal(typed(`${PROD}= Pair.pair_0,0<Nat, Nat> Nat.zero Nat.zero\n`), 'Pair_0,0<Nat, Nat>');
  // A field above both is still refused.
  failsWith('Bad_u,v<a: Type_v>: Type_max<u,0>\n  mk: a -> Bad_u,v<a> = _\n', E.CTOR_UNIVERSE);
});

test('`name = _` is a constructor of the family, and a lone `_` is a family with none', () => {
  const UNIT = 'One_u: Sort_u\n  unit = _\n\n';
  const ib = inductiveOf(UNIT, 'One');
  assert.deepEqual(ib.ctors.map((c) => c.name), ['One.unit']);
  assert.equal(showTerm(ib.ctors[0].type), 'One_u');
  assert.equal(typed(`${UNIT}= One.unit_0\n`), 'One_0');
  const VOID = 'Empty_u: Sort_u\n  _\n\n';
  assert.equal(inductiveOf(VOID, 'Empty').ctors.length, 0);
  assert.ok(inductiveOf(VOID, 'Empty').recursor);
  failsWith('Nat: Type_0\n  rec = _\n', E.RESERVED_NAME);
  failsWith('Nat: Type_0\n  zero = _\n  zero = _\n', E.BAD_DEFINITION);
  failsWith('Nat: Type_0\n  zero = _\n    more\n', E.UNEXPECTED_INDENT);
  // With a param, the constructor's type is the family at its params.
  const L = 'L<A: Type_0>: Type_0\n  nil = _\n\n';
  assert.equal(showTerm(inductiveOf(L, 'L').ctors[0].type), 'L<A>');
});

test('the page says whether a declaration was accepted as an inductive', () => {
  const html = (src: string) => renderHtml(parseScroll(PRE + src)).html.replace(/<span class="kw">([^<]*)<\/span>/g, '$1');
  const ok = html('One_u: Sort_u\n  unit = _\n\nEmpty_u: Sort_u\n  _\n');
  assert.match(ok, /definition-status-ok/);
  assert.match(ok, /1 constructor: <code>One\.unit<\/code>/);
  assert.match(ok, /no constructors, so it is empty/);
  assert.match(ok, /eliminates into any Sort_v/);
  assert.match(html(NATM), /eliminates into any Sort_v; 1 member/);
  // A head ending in a sort with a body and no constructor is a constant, and says so.
  const bad = html('One_u: Sort_u\n  Just one thing.\n');
  assert.match(bad, /definition-status-warn/);
  assert.match(bad, /not an inductive/);
  const count = (h: string) => (h.match(/definition-status"/g) ?? []).length;
  assert.equal(count(html('G: Type_0 = _\n')), count(html('')));
});

test('a member is found through a definition that unfolds to its family', () => {
  const P = 'P<a: Type_0>: Type_0\n  mk: a -> a -> P<a> = _\n  fst: P<a> -> a\n    = (x: P<a>) => x.rec<(z: P<a>) => a, (y: a) => (w: a) => y>\n\n';
  const A = `${P}Q<a: Type_0>: Type_0 = P<a>\n\n`;
  assert.equal(typed(`${A}= (a: Type_0) => (x: Q<a>) => x.fst\n`), '(a: Type_0) -> Q<a> -> a');
});

// ---- levels as a subscript, params in <…>, application beside a name -----------------------

const PRODU =
  'Pair_u,v<a: Type_u, b: Type_v>: Type_max<u,v>\n' +
  '  pair: a -> b -> Pair_u,v<a, b> = _\n' +
  '  fst: Pair_u,v<a, b> -> a\n' +
  '    = (x: Pair_u,v<a, b>) => x.rec<Pair_u,v<a, b> => a, (y: a) => b => y>\n\n' +
  'Top: Prop\n  tt = _\n\nBot: Prop\n  _\n\n';

test('levels follow the name after an underscore, and params go in <…>', () => {
  const src = `${PRODU}= pair_0,0<Top, Top> tt tt\n`;
  assert.equal(typed(src), 'Pair_0,0<Top, Top>');
  const b = lastTerm(src);
  assert.equal(showTerm(b.term), 'Pair.pair_0,0<Top, Top> Top.tt Top.tt');
  // The levels are counted from what the callee declares, so a comma after them is a list's.
  assert.equal(typed(`${PRODU}= (a: Type_0) => (x: Pair_0,0<a, a>) => x.fst\n`), '(a: Type_0) -> Pair_0,0<a, a> -> a');
  failsWith(`${PRODU}= pair_0<Top, Top>\n`, E.BAD_ARITY);
  failsWith(`${PRODU}= pair_0,0,0<Top, Top>\n`, E.BAD_ARITY);
  failsWith(`${PRODU}= pair<Top, Top>\n`, E.BAD_ARITY);
  failsWith(`${PRODU}= pair\n`, E.CALL_NEEDS_ARGS);
});

test('a sort with a max level is a Type, and max and imax are written in level position', () => {
  assert.equal(typed('= (X: Type_max<0,1>) => (x: X) => x\n'), '(X: Type_1) -> X -> X');
  assert.equal(typed('= (X: Type_imax<1,0>) => (x: X) => x\n'), '(X: Type_0) -> X -> X');
  assert.equal(showTerm(lastTerm(`${PRODU}= (a: Type_0) => (b: Type_0) => Pair_0,0<a, b>\n`).term), '(a: Type_0) => (b: Type_0) => Pair_0,0<a, b>');
});

test('a recursor takes its motive level after an underscore and its motive and methods in <…>', () => {
  const src = `${PRODU}= (p: Pair_0,0<Top, Top>) => p.rec<Pair_0,0<Top, Top> => Top, (x: Top) => (y: Top) => x>\n`;
  const b = lastTerm(`${PRE}${src}`);
  const r = check(b.params, b.term, b.delta, b.expect);
  assert.ok(r.ok, r.ok ? '' : r.fault.message);
  failsWith(`${PRODU}= (p: Pair_0,0<Top, Top>) => p.rec<Pair_0,0<Top, Top> => Top>\n`, E.BAD_ARITY);
});

test('printing a term gives a spelling that reads back as the same term', () => {
  const b = lastTerm(`${PRODU}= (p: Pair_0,0<Top, Top>) => p.rec<Pair_0,0<Top, Top> => Top, (x: Top) => (y: Top) => x>\n`);
  const text = showTerm(b.term);
  const again = lastTerm(`${PRODU}= ${text}\n`);
  assert.ok(sameTerm(again.term, b.term), text);
});

test('underscores belong to levels, so a name has none and a renamed binder has digits', () => {
  assert.deepEqual(parseScroll('PSet_Equiv: Type_0\n').blocks.map((x) => x.kind), ['line']);
  const d = lastTerm(`${PRE}probe<x: Nat>: Nat -> Nat = (y: Nat) => x\n`);
  assert.ok(d.term);
});

// ---- levels read off the params ------------------------------------------------------------

const PRODI =
  'Pair<a: Type_u, b: Type_v>: Type_max<u,v>\n' +
  '  pair: a -> b -> Pair<a, b> = _\n' +
  '  fst: Pair<a, b> -> a\n' +
  '    = (x: Pair<a, b>) => x.rec<Pair<a, b> => a, (y: a) => b => y>\n\n' +
  'Top: Prop\n  tt = _\n\nBot: Prop\n  _\n\n';

test('a level that a param mentions is not written: the args say it', () => {
  const src = `${PRE}${PRODI}= Pair.pair<Nat, Top> Nat.zero Top.tt\n`;
  assert.equal(typed(src), 'Pair<Nat, Top>');
  // The levels are in the term, and are not in what it is called as.
  assert.equal(showTerm(lastTerm(src).term), 'Pair.pair<Nat, Top> Nat.zero Top.tt');
});

test('the levels read off the args are the smallest that fit them', () => {
  const lv = (src: string) => {
    const t = lastTerm(`${PRE}${PRODI}${src}\n`).term as any;
    let h = t;
    while (h.t === 'app' || h.t === 'lam') h = h.t === 'app' ? h.fn : h.body;
    return h.levels.map(showLevel);
  };
  assert.deepEqual(lv('= Pair.pair<Nat, Top> Nat.zero Top.tt'), ['0', '0']);
  assert.deepEqual(lv('= Pair.pair<Top, Top> Top.tt Top.tt'), ['0', '0']);
  assert.deepEqual(lv('= (A: Type_2) => (B: Type_0) => Pair.pair<A, B>'), ['2', '0']);
});

test('a level the params do not mention is declared, and is written after the name', () => {
  const src = `${PRE}One_u: Type_u\n  star = _\n\n= star_3\n`;
  assert.equal(typed(src), 'One_3');
  failsWith(`${PRE}One_u: Type_u\n  star = _\n\n= star\n`, E.CALL_NEEDS_ARGS);
  failsWith(`${PRE}Bad<x: Nat>: Type_u = Nat\n`, E.BAD_DEFINITION);
  failsWith(`${PRE}Bad<x: Nat>: Type_u+1 = Nat\n`, E.BAD_DEFINITION);
});

test('a level that only a max in the params mentions cannot be read off, so it is declared', () => {
  failsWith('Bad<X: Type_max<u,v>>: Type_0 = Nat\n', E.BAD_DEFINITION);
  const t = lastTerm(`${PRE}Fine_u,v<X: Type_max<u,v>>: Type_0 = Nat\n\n= (x: Fine_1,2<Nat>) => x\n`);
  assert.ok(check(t.params, t.term, t.delta, t.expect).ok);
});

test('a call that leaves out the arg a level is read from is an error', () => {
  failsWith(`${PRE}${PRODI}= Pair<Nat>\n`, E.BAD_ARITY);
});

test('a member reads its own levels off its own params, and the family\'s off the receiver', () => {
  const src =
    `${PRE}Box<a: Type_u>: Type_u\n  box: a -> Box<a> = _\n` +
    '  mapb<b: Type_v>: Box<a> -> (a -> b) -> Box<b>\n' +
    '    = (x: Box<a>) => (f: a -> b) => Box.box<b> (f (x.rec<Box<a> => a, (y: a) => y>))\n\n';
  const t = lastTerm(`${src}= (x: Box<Nat>) => x.mapb<Nat> Nat.succ\n`);
  assert.ok(check(t.params, t.term, t.delta, t.expect).ok);
  assert.equal(showTerm(t.term), '(x: Box<Nat>) => x.mapb<Nat> Nat.succ');
});

test('a head with inferred levels prints and reads back without them', () => {
  const b = lastTerm(`${PRE}${PRODI}= (p: Pair<Nat, Top>) => p.fst\n`);
  const text = showTerm(b.term);
  assert.doesNotMatch(text, /_\d/);
  const again = lastTerm(`${PRE}${PRODI}= ${text}\n`);
  assert.ok(sameTerm(again.term, b.term), text);
});

test('a recursor reads its motive level off the motive, the smallest sort it lands in', () => {
  const ok = (src: string) => {
    const t = lastTerm(src);
    assert.ok(check(t.params, t.term, t.delta, t.expect).ok);
    return t;
  };
  const t = ok(`${PRE}${PRODI}= (p: Pair<Nat, Top>) => p.rec<Pair<Nat, Top> => Nat, (x: Nat) => (y: Top) => x>\n`);
  assert.equal(showTerm(t.term), '(p: Pair<Nat, Top>) => p.rec<Pair<Nat, Top> => Nat, (x: Nat) => (y: Top) => x>');
  // Into Prop it lands at 0 and into Type_n at n+1, so the level is whatever the motive says.
  ok(`${PRE}${PRODI}= (p: Pair<Nat, Top>) => p.rec<Pair<Nat, Top> => Top, (x: Nat) => (y: Top) => y>\n`);
  failsWith(`${PRE}${PRODI}= (p: Pair<Nat, Top>) => p.rec_1<Pair<Nat, Top> => Nat, (x: Nat) => (y: Top) => x>\n`, E.BAD_ARITY);
});

// ---- derived types: a type that is a family under its own name -----------------------------

const FAM = 'P<a: Type_0>: Type_0\n  mk: a -> a -> P<a> = _\n  fst: P<a> -> a\n    = (x: P<a>) => x.rec<(z: P<a>) => a, (y: a) => (w: a) => y>\n\n';
/** A derived type `Q` of `P`, with its body's extra lines (renames) after the `=` line. */
const DERIVED = (extra = '') => `${FAM}Q<a: Type_0>: Type_0\n  = P<a>\n${extra}\n`;

test('a derived type is a type former of its own, taking the family\'s params', () => {
  assert.equal(typed(`${DERIVED()}= (a: Type_0) => (x: Q<a>) => x\n`), '(a: Type_0) -> Q<a> -> Q<a>');
});

test('a derived type gets the family\'s constructors under their short names', () => {
  assert.equal(typed(`${DERIVED()}= (a: Type_0) => (x: a) => (y: a) => Q.mk<a> x y\n`), '(a: Type_0) -> a -> a -> Q<a>');
});

test('a derived type takes its family\'s recursor under its own name', () => {
  assert.equal(
    typed(`${DERIVED()}= (a: Type_0) => (x: Q<a>) => x.rec<(z: Q<a>) => a, (y: a) => (w: a) => y>\n`),
    '(a: Type_0) -> (x: Q<a>) -> ((z: Q<a>) => a) x',
  );
});

test('an explicit rename in a derived type replaces the automatic name of that constructor', () => {
  const src = DERIVED('  pair = P.mk<a>\n');
  assert.equal(typed(`${src}= (a: Type_0) => (x: a) => (y: a) => Q.pair<a> x y\n`), '(a: Type_0) -> a -> a -> Q<a>');
  // The renamed constructor no longer has its automatic name, so the old one is not in scope.
  assert.throws(() => typed(`${src}= (a: Type_0) => (x: a) => (y: a) => Q.mk<a> x y\n`), (e: { code?: string }) => e.code === E.NO_MEMBER);
});

test('a derived type renames only a constructor of its family', () => {
  assert.throws(() => parseScroll(`${PRE}${DERIVED('  pair = Nat\n')}`), (e: { code?: string }) => e.code === E.BAD_DEFINITION);
});

// ---- built in: Unit, Void and Prod, with () and A*B and (a, b) and x.0 ---------------------

test('Unit, Void and Prod are in every document, and their names are reserved', () => {
  assert.equal(typed('= ()\n'), 'Unit_0');
  assert.equal(typed('= (x: Unit_0) => x\n'), 'Unit_0 -> Unit_0');
  assert.equal(typed('= (x: Void_0) => x.rec<(z: Void_0) => Nat>\n'), '(x: Void_0) -> ((z: Void_0) => Nat) x');
  for (const name of ['Unit', 'Void', 'Prod']) failsWith(`${name}: Type_0 = _\n`, E.RESERVED_NAME);
  failsWith('T: Type_0\n  rec = _\n', E.RESERVED_NAME);
});

test('() is the unit at level 0 unless a level touches it, and Unit eliminates into anything', () => {
  assert.equal(typed('= ()_1\n'), 'Unit_1');
  assert.equal(typed('= (x: Unit_1) => x.rec<(z: Unit_1) => Nat, Nat.zero>\n'), '(x: Unit_1) -> ((z: Unit_1) => Nat) x');
  failsWith('= ()_0,1\n', E.BAD_ARITY);
});

test('A*B is the product, grouped to the right and tighter than an arrow', () => {
  assert.equal(typed('= (p: Nat*B) => p\n'), 'Nat*B -> Nat*B');
  assert.equal(typed('= (p: Nat*B*Unit_0) => p\n'), 'Nat*B*Unit_0 -> Nat*B*Unit_0');
  assert.equal(typed('= (f: Nat*B -> Nat) => f\n'), '(Nat*B -> Nat) -> Nat*B -> Nat');
  assert.equal(typed('= (f: Nat -> Nat*B) => f\n'), '(Nat -> Nat*B) -> Nat -> Nat*B');
  // Brackets say what grouping is wanted.
  assert.equal(typed('= (p: (Nat*B)*Nat) => p\n'), '(Nat*B)*Nat -> (Nat*B)*Nat');
  assert.equal(typed('= (p: Nat*(B*Nat)) => p\n'), 'Nat*B*Nat -> Nat*B*Nat');
  assert.equal(typed('= (x: Nat) => (x, x)\n'), 'Nat -> Nat*Nat');
  failsWith('= (p: Nat*) => p\n', E.EMPTY_TERM);
});

test('A*B is Prod<A, B>, at the levels its types say', () => {
  const a = lastOf('= (p: Nat*B) => p\n').term;
  const b = lastOf('= (p: Prod<Nat, B>) => p\n').term;
  assert.ok(sameTerm(a, b));
  assert.equal(showTerm(lastOf('= (A: Type_2) => (x: A) => (x, x)\n').term), '(A: Type_2) => (x: A) => (x, x)');
  assert.equal(typed('= (A: Type_2) => (x: A) => (x, x)\n'), '(A: Type_2) -> A -> A*A');
});

test('(a, b, c) is a pair of a and a pair, and its parts are .0 .1 .2 from the left', () => {
  assert.equal(typed('= (Nat.zero, ())\n'), 'Nat*Unit_0');
  const triple = '= (x: Nat) => (y: B) => (x, y, ())\n';
  assert.equal(typed(triple), 'Nat -> B -> Nat*B*Unit_0');
  const p = 'p: Nat*B*Unit_0 |- ';
  assert.equal(typedAlone(`${p}p.0`), 'Nat');
  assert.equal(typedAlone(`${p}p.1`), 'B');
  assert.equal(typedAlone(`${p}p.2`), 'Unit_0');
  // The halves of the outer pair stay what they were.
  assert.equal(typedAlone(`${p}p.fst`), 'Nat');
  assert.equal(typedAlone(`${p}p.snd`), 'B*Unit_0');
  // A part past the last, and a part of what is not a tuple, are both a member that is not there.
  failsWith('p: Nat*B |- p.2', E.NO_MEMBER);
  failsWith('n: Nat |- n.0', E.NO_MEMBER);
});

test('a projection reduces, and a tuple eliminates as the Prod it is', () => {
  const t = `= (Nat.zero, (Nat.succ Nat.zero, ())).1\n`;
  assert.equal(typed(t), 'Nat');
  assert.equal(showTerm(normalForm(lastOf(t).term, lastOf(t).delta).term), 'Nat.succ Nat.zero');
  assert.equal(
    typed('= (p: Nat*B) => p.rec<(z: Nat*B) => Nat, (x: Nat) => (y: B) => x>\n'),
    '(p: Nat*B) -> ((z: Nat*B) => Nat) p',
  );
});

test('the old name of the recursor is pointed at the new one', () => {
  failsWith('= (n: Nat) => n._rec<(z: Nat) => Nat, Nat.zero, (k: Nat) => (ih: Nat) => ih>\n', E.NO_MEMBER);
});

/** The type a term line writes, as a term: the second half of `= (p: T) => p`'s own type. */
const typedType = (ty: string): Type => {
  const b = lastOf(`= (p: ${ty}) => p\n`);
  return (b.term as Extract<Type, { t: 'lam' }>).type;
};

test('a derived type of a built-in is a type of its own, with the sugar for its constructors', () => {
  const src = 'And<a: Prop, b: Prop>: Type_0 = a*b\n\n';
  assert.equal(typed(`${src}= true\n`), 'True');
  assert.equal(typed(`${src}= (a: Prop) => (b: Prop) => (x: a) => (y: b) => And.pair<a, b> x y\n`), '(a: Prop) -> (b: Prop) -> a -> b -> And<a, b>');
  assert.equal(typed(`${src}= (a: Prop) => (b: Prop) => (p: And<a, b>) => p.fst\n`), '(a: Prop) -> (b: Prop) -> And<a, b> -> a');
});

test('products, pairs and the unit print as they are written, and keywords are set apart', () => {
  const b = lastOf('= (x: Nat) => (x, (x, x))\n');
  assert.equal(showTerm(b.term), '(x: Nat) => (x, x, x)');
  assert.equal(showRaw(b.term), '(x: Nat) => (x, x, x)');
  assert.equal(showCode(b.term), '(Nat x) => { (x, x, x) }');
  assert.equal(showRaw(lastOf('= ()_2\n').term), '()_2');
  const ty = lastOf('= (p: Nat*B*Nat) => p\n').term;
  assert.equal(showRaw(ty), '(p: Nat*B*Nat) => p');
  assert.equal(texOfTerm(lastOf('= (x: Nat) => (x, x)\n').term).includes('\\left('), true);
  assert.equal(texOfTerm((typedType('Nat*B') as Type)).includes('\\times'), true);
  assert.equal(
    keywordHtml('Prod&lt;Type_max&lt;u,v&gt;+1, Prop&gt; x.rec Unit_0 maxx'),
    '<span class="kw">Prod</span>&lt;<span class="kw">Type</span>_<span class="kw">max</span>&lt;u,v&gt;+1, <span class="kw">Prop</span>&gt; x.<span class="kw">rec</span> <span class="kw">Unit</span>_0 maxx',
  );
});

test('A+B is the sum, with inl/inr and n-ary injections', () => {
  assert.equal(typed('= (p: Nat+B) => p\n'), 'Nat+B -> Nat+B');
  assert.equal(typed('= inl<Nat, B> Nat.zero\n'), 'Nat+B');
  assert.equal(typed('= (x: B) => inr<Nat, B> x\n'), 'B -> Nat+B');
  assert.equal(typed('= 0<Nat, B> Nat.zero\n'), 'Nat+B');
  assert.equal(typed('= (x: B) => 1<Nat, B> x\n'), 'B -> Nat+B');
  assert.equal(typed('= 0<Nat, B, Nat> Nat.zero\n'), 'Nat+B+Nat');
  assert.equal(typed('= (x: B) => 1<Nat, B, Nat> x\n'), 'B -> Nat+B+Nat');
  assert.equal(showTerm(lastOf('= (p: Nat+B+Nat) => p\n').term), '(p: Nat+B+Nat) => p');
});

test('cases eliminate a sum into a common type', () => {
  assert.equal(
    typed('= (a: Nat) => a | (b: B) => Nat.zero\n'),
    '(x: Nat+B) -> ((x: Nat+B) => Nat) x',
  );
});

test('Sigma is (a:A)*B and (x:A, t), and True/False/absurd are built in', () => {
  assert.equal(typed('= (p: (a: Nat)*B) => p\n'), '(a: Nat)*B -> (a: Nat)*B');
  assert.equal(typed('= (n: Nat) => (n: Nat, Nat.succ n)\n'), 'Nat -> (n: Nat)*Nat');
  assert.equal(typed('= true\n'), 'True');
  assert.equal(typed('= (x: False) => x.absurd<Nat>\n'), 'False -> Nat');
  assert.equal(typed('= (x: Void_1) => x.absurd<Nat>\n'), 'Void_1 -> Nat');
  failsWith('Sum: Type_0 = _\n', E.RESERVED_NAME);
  failsWith('True: Prop = _\n', E.RESERVED_NAME);
});

test('structure-like inductives get field projections, and conversion has structure η', () => {
  // Prod and Sigma projections are generated from the named binders.
  assert.equal(typed('= (p: Nat*B) => p.fst\n'), 'Nat*B -> Nat');
  assert.equal(typed('= (p: Nat*B) => p.snd\n'), 'Nat*B -> B');
  assert.equal(typed('= (p: (a: Nat)*B) => p.fst\n'), '(a: Nat)*B -> Nat');
  // snd's type is b (p.fst); with b = (a: Nat) => Nat that application is what is derived.
  assert.equal(typed('= (p: (a: Nat)*Nat) => p.snd\n'), '(p: (a: Nat)*Nat) -> ((a: Nat) => Nat) p.fst');
  assert.equal(typedAlone('p: (a: Nat)*Nat |- p.snd'), '((a: Nat) => Nat) p.fst');
  // Structure η: P p ≡ P (p.fst, p.snd), so a proof of the former is one of the latter.
  const eta =
    'P: Nat*Nat -> Prop = (p: Nat*Nat) => True\n\n' +
    'u: (p: Nat*Nat) -> P p = (p: Nat*Nat) => true\n\n' +
    'w: (p: Nat*Nat) -> P (p.fst, p.snd) = (p: Nat*Nat) => u p\n';
  assert.equal(typed(eta), '(p: Nat*Nat) -> P (p.fst, p.snd)');
  // Unit η: Q x ≡ Q (), for x : Unit.
  const ueta =
    'Q: Unit_0 -> Prop = (x: Unit_0) => True\n\n' +
    'v: (x: Unit_0) -> Q x = (x: Unit_0) => true\n\n' +
    'w: (x: Unit_0) -> Q () = (x: Unit_0) => v x\n';
  assert.equal(typed(ueta), 'Unit_0 -> Q ()');
  // A user structure with named fields gets the same treatment.
  const S =
    'S<a: Type_0>: Type_0\n  mk: (fst: a) -> (snd: a) -> S<a> = _\n\n';
  assert.equal(typed(`${S}= (a: Type_0) => (x: S<a>) => x.fst\n`), '(a: Type_0) -> S<a> -> a');
  assert.equal(typed(`${S}= (a: Type_0) => (x: a) => (y: a) => S.mk<a> x y\n`), '(a: Type_0) -> a -> a -> S<a>');
});
