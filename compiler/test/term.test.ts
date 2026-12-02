import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../scroll/ast';
import { E } from '../scroll/errors';
import { parseScroll } from '../scroll/parse';
import {
  app,
  arrow,
  con,
  DEAD,
  freeVars,
  parseTerm,
  pi,
  conv,
  form,
  lam,
  levelEq,
  levelLeq,
  levelNeverZero,
  lvl,
  reduceOnce,
  sameTerm,
  showTerm,
  size,
  subst,
  v,
  weak,
  weakOnce,
  TYPE0,
  type Delta,
  type Level,
  type Term,
  type Type,
} from '../scroll/term';
import { texOfName, texOfSymbol, texOfTerm } from '../scroll/tex';
import { tokenize } from '../scroll/tokens';

/** A `Π` over a type, which is what a binder annotated `Type_0` is. */
const all = (param: string, body: Type): Type => pi(param, TYPE0, body);
/** A declared type name, which is a variable like any other. */
const base = v;

const N = base('Nat');
const NN = arrow(N, N);

/** Parse a term the way a `=` line does, but without the line or a scope to check against. */
const term = (src: string): Term => parseTerm(tokenize(src, 1));

/** A term as plain notation, the way an error message writes one. */
const show = (t: Term, prec = 0): string => showTerm(t, prec);

const parsed = (src: string) => show(term(src));

function fails(src: string, code: string) {
  assert.throws(() => term(src), (e: { code?: string }) => e.code === code, src);
}

const blocks = (src: string): Block[] => parseScroll(src).blocks;
const kinds = (src: string) => blocks(src).map((b) => b.kind);

const broken = (src: string, code: string) =>
  assert.throws(() => parseScroll(src), (e: { code?: string }) => e.code === code, src);

/** The last term block in a document, wherever it is nested. */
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
  walk(blocks(src));
  return found[found.length - 1];
}

const BASE = 'Nat: Type_0 = _\n\nB: Type_0 = _\n\n';

/**
 * A term read with a context: `x: Nat, y: Nat |- term` is the constant `probe<x: Nat, y: Nat>`
 * whose body is the term, which is how a term gets free variables now that a term line has
 * no params of its own.
 */
const probe = (src: string, pre = BASE): string => {
  const at = src.indexOf(' |- ');
  if (at < 0) return `${pre}${src}\n`;
  return `${pre}probe<${src.slice(0, at)}>: Nat\n  = ${src.slice(at + 4)}\n`;
};

const inScope = (src: string): string => show(lastTerm(probe(src)).term);

// ---- types ------------------------------------------------------------------------------

/** The type of the only param of a one-param constant, which is how a type gets parsed. */
function typeOf(src: string): Type {
  const [b] = parseScroll(`${BASE}f<x: ${src}>: Nat = x\n`).blocks.slice(-1);
  assert.equal(b.kind, 'defn');
  return (b as Extract<Block, { kind: 'defn' }>).params[0].type;
}

test('an arrow groups to the right, which is what makes a type read as an argument list', () => {
  assert.deepEqual(typeOf('Nat -> Nat -> Nat'), arrow(N, arrow(N, N)));
  assert.equal(showTerm(typeOf('Nat -> Nat -> Nat')), 'Nat -> Nat -> Nat');
});

test('brackets in a type group and do nothing else', () => {
  assert.deepEqual(typeOf('(Nat -> Nat) -> Nat'), arrow(NN, N));
  assert.equal(showTerm(typeOf('(Nat -> Nat) -> Nat')), '(Nat -> Nat) -> Nat');
  assert.deepEqual(typeOf('(Nat)'), N);
});

test('types are equal when they are written the same, there being nothing to unify', () => {
  assert.ok(sameTerm(arrow(N, N), typeOf('Nat -> Nat')));
  assert.ok(!sameTerm(arrow(N, N), N));
  assert.ok(!sameTerm(base('Nat'), base('B')));
});

test('a base type has to be declared, because no type anywhere is inferred', () => {
  broken('Nat: Type_0 = _\n\nBad<x: Blah>: Nat = _\n', E.UNKNOWN_TYPE);
  broken('Nat: Type_0 = _\n\n= (x: Blah) => x\n', E.UNKNOWN_TYPE);
});

test('Type_0 may be built into a kind, indexed by a type or by a term', () => {
  // A kind is a type of types: over a type, over a kind, or over a term (the last edge).
  for (const kind of [
    'Type_0 -> Type_0',
    '(X: Type_0) -> Type_0',
    '(Type_0 -> Type_0) -> Type_0',
    'Nat -> Type_0',
    '(n: Nat) -> Type_0',
  ]) {
    assert.ok(parseScroll(`Nat: Type_0 = _\n\nP: ${kind} = _\n`), kind);
  }
});

test('a binder over a term is an arrow, the binder being one the body can never use', () => {
  assert.ok(sameTerm(typeOf('(x: Nat) -> B'), arrow(N, base('B'))));
  assert.ok(sameTerm(typeOf('(x: Nat -> Nat) -> B'), arrow(NN, base('B'))));
  // Which name it was written with makes no difference at all, nothing being able to use it.
  assert.ok(sameTerm(typeOf('(a: Nat) -> B'), typeOf('(b: Nat) -> B')));
  assert.equal(showTerm(typeOf('(x: Nat) -> B')), 'Nat -> B');
});

test('a binder over a type is a Pi, and its body may use what it binds', () => {
  assert.ok(sameTerm(typeOf('(X: Type_0) -> X -> X'), all('X', arrow(base('X'), base('X')))));
  assert.equal(
    showTerm(typeOf('(X: Type_0) -> (Y: Type_0) -> X -> Y')),
    '(X: Type_0) -> (Y: Type_0) -> X -> Y',
  );
  assert.ok(sameTerm(typeOf('((X: Type_0) -> X) -> Nat'), arrow(all('X', base('X')), N)));
});

test('a Pi is equal up to the name it binds, and an arrow has no name to speak of', () => {
  assert.ok(sameTerm(typeOf('(X: Type_0) -> X -> X'), typeOf('(Y: Type_0) -> Y -> Y')));
  assert.ok(
    !sameTerm(typeOf('(X: Type_0) -> (Y: Type_0) -> X'), typeOf('(X: Type_0) -> (Y: Type_0) -> Y')),
  );
  // A free name stands for itself, so the same spelling bound and free is not the same.
  assert.ok(!sameTerm(all('Y', arrow(base('X'), N)), all('X', arrow(base('X'), N))));
});

test('a type variable is in scope for the body of its binder and no further', () => {
  broken('Nat: Type_0 = _\n\nBad<f: ((X: Type_0) -> X) -> X>: Nat = _\n', E.UNKNOWN_TYPE);
  assert.ok(typeOf('(X: Type_0) -> X -> X'));
});

test('instantiating renames a binder that would catch the type going in', () => {
  const inner = all('X', arrow(base('Y'), base('X')));
  assert.deepEqual(subst(inner, 'Y', base('X')), all('X1', arrow(base('X'), base('X1'))));
  // Nothing to catch, nothing to rename.
  assert.deepEqual(subst(inner, 'Y', base('Z')), all('X', arrow(base('Z'), base('X'))));
  // Shadowed, so the binder's own name is a different variable from there down.
  assert.deepEqual(subst(all('X', base('X')), 'X', N), all('X', base('X')));
});

// ---- the term grammar -------------------------------------------------------------------

test('a variable is applied by writing the argument beside it', () => {
  assert.equal(inScope('f: Nat -> Nat, x: Nat |- f x'), 'f x');
  assert.equal(inScope('f: (X: Type_0) -> X, x: Nat |- f Nat'), 'f Nat');
  // An argument is a term of its own, which a bracket keeps whole.
  assert.equal(inScope('f: (X: Type_0) -> X |- f (Nat -> B)'), 'f (Nat -> B)');
  assert.equal(inScope('f: Nat -> Nat, x: Nat |- f (((y: Nat) => y) x)'), 'f (((y: Nat) => y) x)');
});

test('application groups to the left, and its arguments are atoms', () => {
  assert.equal(parsed('f g x'), 'f g x');
  assert.deepEqual(term('f g x'), app(app(v('f'), v('g')), v('x')));
  assert.equal(parsed('f (g x)'), 'f (g x)');
  assert.deepEqual(term('f (g x)'), app(v('f'), app(v('g'), v('x'))));
});

test('a binder over a type puts its name in scope as one, for its body and no further', () => {
  assert.equal(inScope('= (X: Type_0) => (x: X) => x'), '(X: Type_0) => (x: X) => x');
  // `X` is a type inside the binder and nothing outside it, so the second use is a term.
  assert.equal(
    inScope('f: Nat -> Nat, X: Nat |- ((X: Type_0) => (x: X) => x) Nat (f X)'),
    '((X: Type_0) => (x: X) => x) Nat (f X)',
  );
});

test('a star is a word like any other now, and the checker is what turns one down', () => {
  const b = lastTerm(probe('f: (X: Type_0) -> X |- f Type_0'));
  assert.deepEqual(b.term, app(v('f'), TYPE0));
});

test("a binder's body is the rest of its context, so it runs as far right as it can", () => {
  assert.equal(parsed('(x: Nat) => f x'), '(x: Nat) => f x');
  assert.equal(parsed('((x: Nat) => f) x'), '((x: Nat) => f) x');
  assert.equal(parsed('(x: Nat) => (y: Nat) => x y'), '(x: Nat) => (y: Nat) => x y');
});

test("a binder's type is greedy too, so the body starts after the brackets", () => {
  assert.equal(parsed('(f: Nat -> Nat) => f x'), '(f: Nat -> Nat) => f x');
  assert.equal(parsed('(f: (Nat -> Nat) -> Nat) => f'), '(f: (Nat -> Nat) -> Nat) => f');
});

test('a type with no name in front of "=>" is a binder nothing can use', () => {
  assert.deepEqual(term('Nat => x'), lam(DEAD, v('Nat'), v('x')));
});

test('brackets around one term are only brackets', () => {
  assert.equal(parsed('((x))'), 'x');
  assert.equal(parsed('((x: Nat) => x) y'), '((x: Nat) => x) y');
});

test('a term is names, brackets, calls, binders and members, and nothing else', () => {
  fails('x % y', E.NOT_A_TERM);
  fails('#under', E.NOT_A_TERM);
  fails('\\x : Nat x', E.NOT_A_TERM);
  // A comma only separates arguments, so outside a call there is nothing for it to separate.
  fails('x, y', E.NOT_A_TERM);
});

test('a bracket with no term in it, and a binder with no body, are both empty', () => {
  fails('(,)', E.EMPTY_TERM);
  fails('(a,)', E.EMPTY_TERM);
  fails('(x: Nat) =>', E.EMPTY_TERM);
});

test('a binder has to say what it binds over', () => {
  fails('(x: Nat) y', E.NOT_A_TERM);
  fails('(x:) => x', E.EMPTY_TERM);
});

test('an unmatched bracket is reported from the side that has no partner', () => {
  fails('(f x', E.UNCLOSED_GROUP);
  fails('f x)', E.UNEXPECTED_CLOSE);
});

// ---- substitution -----------------------------------------------------------------------

test('free variables are the ones no binder above them accounts for', () => {
  // A type is written out of names like everything else, so `Nat` is free here too.
  assert.deepEqual([...freeVars(term('(x: Nat) => f x y'))], ['Nat', 'f', 'y']);
  assert.deepEqual([...freeVars(term('(x: Nat) => (y: Nat) => x y'))], ['Nat']);
});

test('substitution replaces the free occurrences and leaves a shadowed name alone', () => {
  assert.equal(show(subst(term('f x'), 'x', v('y'))), 'f y');
  assert.equal(show(subst(term('(x: Nat) => x'), 'x', v('y'))), '(x: Nat) => x');
});

test('a binder that would capture the argument is renamed first, keeping its type', () => {
  // The `y` being substituted in is free, so the binder `y` cannot be allowed to catch it.
  assert.equal(show(subst(term('(y: Nat) => x'), 'x', v('y'))), '(y1: Nat) => y');
});

test('renaming reuses the name it came from, counting up rather than piling suffixes on', () => {
  assert.equal(show(subst(term('(y1: Nat) => x'), 'x', v('y1'))), '(y2: Nat) => y1');
});

test('nothing is renamed when nothing would be captured', () => {
  assert.equal(show(subst(term('(y: Nat) => x'), 'x', v('z'))), '(y: Nat) => z');
});

// ---- reduction --------------------------------------------------------------------------

/** Every step of the derivation of `src`, the original first, stopping after `limit`. */
function steps(src: string, delta: Delta = {}, limit = 12): string[] {
  let t = term(src);
  const out = [show(t)];
  for (let i = 0; i < limit; i++) {
    const next = reduceOnce(t, delta);
    if (!next) break;
    t = next;
    out.push(show(t));
  }
  return out;
}

test('a term with no redex is already in normal form', () => {
  assert.equal(reduceOnce(term('(x: Nat) => f x')), undefined);
  assert.equal(reduceOnce(term('f g x')), undefined);
});

test('one step at a time, leftmost and outermost first', () => {
  assert.deepEqual(steps('((f: Nat -> Nat) => (x: Nat) => f (f x)) ((y: Nat) => y) z'), [
    '((f: Nat -> Nat) => (x: Nat) => f (f x)) ((y: Nat) => y) z',
    '((x: Nat) => ((y: Nat) => y) (((y: Nat) => y) x)) z',
    '((y: Nat) => y) (((y: Nat) => y) z)',
    '((y: Nat) => y) z',
    'z',
  ]);
});

test('reduction goes under a binder too, so a normal form really is one', () => {
  assert.deepEqual(steps('(x: Nat) => ((y: Nat) => y) x'), [
    '(x: Nat) => ((y: Nat) => y) x',
    '(x: Nat) => x',
  ]);
});

test('the outermost redex is taken first, so an argument never looked at is never reduced', () => {
  assert.deepEqual(steps('((x: Nat) => (y: Nat) => y) (((z: Nat) => z) w)', {}, 3), [
    '((x: Nat) => (y: Nat) => y) (((z: Nat) => z) w)',
    '(y: Nat) => y',
  ]);
});

test('a well-typed term cannot diverge, but it can still grow, which the browser watches', () => {
  // Church two applied to itself: it terminates, as every typed term does, but the term it
  // passes through is several times the one it started as. The size guard exists for that.
  const two = (t: string) => `(((f: (${t}) -> (${t})) => (x: ${t}) => f (f x)))`;
  const src = `${two('Nat -> Nat')} ${two('Nat')}`;
  let t = term(src);
  const first = size(t);
  let largest = first;
  let n = 0;
  for (;;) {
    const next = reduceOnce(t);
    if (!next) break;
    t = next;
    largest = Math.max(largest, size(t));
    assert.ok(++n < 100, 'a typed term has to stop');
  }
  assert.ok(largest > first, `grew from ${first} to ${largest}`);
});

// ---- the blocks -------------------------------------------------------------------------

const PRE = 'Nat: Type_0\n  zero: Nat = _\n  succ: Nat -> Nat = _\n\n';
/** `Nat` as PRE declares it: the type former, a constant under `$Nat`. */
const NI = con('$Nat', []);

test('a line opening with = is a term block, with nothing in its context', () => {
  const b = lastTerm(`${PRE}= Nat.zero\n`);
  assert.deepEqual(b.params, []);
  assert.equal(show(b.term), 'Nat.zero');
});

test('the params of a constant are the types of its free variables, and Γ at the root', () => {
  const b = lastTerm(probe('f: Nat -> Nat, x: Nat |- f x', PRE));
  assert.deepEqual(
    b.params.map((p) => `${p.name}:${showTerm(p.type)}`),
    ['f:Nat -> Nat', 'x:Nat'],
  );
  assert.equal(show(b.term), 'f x');
});

test('a free variable with no param to type it has no type at all, so it is an error', () => {
  broken(`${PRE}= y\n`, E.FREE_VARIABLE);
  broken(`${PRE}probe<x: Nat>: Nat = f x\n`, E.FREE_VARIABLE);
});

test('a name cannot be given a type twice on one head', () => {
  broken(`${PRE}probe<x: Nat, x: Nat>: Nat = x\n`, E.DUPLICATE_PARAM);
});

test('a term is not prose, so it ends the run it lands in rather than joining it', () => {
  // PRE is one inductive block; then two prose lines, a term, and two more prose lines.
  assert.deepEqual(kinds(`${PRE}one\ntwo\n= Nat.zero\nthree\nfour\n`).slice(1), [
    'list',
    'term',
    'list',
  ]);
});

test('a term ends with its line, so nothing under it can be its body', () => {
  broken(`${PRE}= Nat.zero\n  more\n`, E.UNEXPECTED_INDENT);
});

test('a word followed by a colon is ordinary prose, not a definition that went wrong', () => {
  assert.deepEqual(kinds('Note: 2 + 2 = 4 is a fact.\n'), ['line']);
  assert.deepEqual(kinds('Note: this has no body.\n'), ['line']);
  // With a body to own, a colon is still prose when what follows it is not a type.
  assert.deepEqual(kinds('Note: this is prose.\n  and a body.\n'), ['heading']);
  // But a head with an "=" is a definition however its type reads.
  broken(`${PRE}Blah<x: Nat>: Blah = x\n`, E.UNKNOWN_TYPE);
});

test('an escaped equals is prose, which is how a line can start with one', () => {
  assert.deepEqual(kinds('\\= x\n'), ['line']);
});

// ---- definitions ------------------------------------------------------------------------

test('a head with params and a term is a constant, its params being what a call supplies', () => {
  const [b] = blocks(`${PRE}Twice<f: Nat -> Nat, x: Nat>: Nat = f (f x)\n`).slice(-1);
  assert.equal(b.kind, 'defn');
  if (b.kind !== 'defn') return;
  assert.deepEqual(b.declared, NI);
  assert.deepEqual(
    b.params.map((p) => p.name),
    ['f', 'x'],
  );
  assert.equal(show(b.body!), 'f (f x)');
});

test('"= _" is an axiom, which is nullary and never unfolds', () => {
  const [b] = blocks('Nat: Type_0 = _\n\nzero: Nat = _\n').slice(-1);
  assert.equal(b.kind, 'defn');
  if (b.kind !== 'defn') return;
  assert.deepEqual(b.params, []);
  assert.equal(b.body, undefined);
  assert.equal(reduceOnce(con('zero', []), { zero: { type: N, params: [], levels: [] } }), undefined);
});

test('an axiom gets its arrows from its own type, which is what applies it', () => {
  const b = lastTerm(`${PRE}= Nat.succ Nat.zero\n`);
  assert.equal(show(b.term), 'Nat.succ Nat.zero');
});

test('": Type_0" declares a base type, and a type is not something a term defines', () => {
  const [b] = blocks('Nat: Type_0 = _\n').slice(-1);
  assert.deepEqual(b.kind === 'defn' && b.declared, TYPE0);
});

test('a head with no "=" and no body is a line of prose', () => {
  assert.deepEqual(kinds('Loose: Nat\n'), ['line']);
});

test('a head with a body and no "=" owns that body', () => {
  const [b] = blocks('Nat: Type_0\n  The natural numbers.\n').slice(-1);
  assert.equal(b.kind, 'defn');
  assert.equal(b.kind === 'defn' && b.children.length, 1);
});

test('a definition and its body are one thing, so a blank line between them is not one', () => {
  broken('Nat: Type_0 = _\n\nId: Nat -> Nat\n\n  = (x: Nat) => x\n', E.BAD_DEFINITION);
});

test('which of two terms defines the constant is unclear, so two is not allowed', () => {
  broken(`${PRE}Id: Nat -> Nat\n  = (x: Nat) => x\n  = (y: Nat) => y\n`, E.TOO_MANY_TERMS);
});

test('a definition with "=" on its head may own a body of prose', () => {
  const [b] = blocks(`${PRE}Id: Nat -> Nat = (x: Nat) => x\n  The identity.\n`).slice(-1);
  assert.equal(b.kind === 'defn' && b.children.length, 2);
  assert.equal(b.kind === 'defn' && show(b.body!), '(x: Nat) => x');
});

test('prose can sit beside the term that defines the constant', () => {
  const [b] = blocks(`${PRE}Id: Nat -> Nat\n  The one that gives back what it was given.\n\n  = (x: Nat) => x\n`).slice(-1);
  assert.equal(b.kind === 'defn' && b.children.length, 2);
  assert.equal(b.kind === 'defn' && show(b.body!), '(x: Nat) => x');
});

test('the term in a quote may be "= _", which says it is an axiom with prose to go with it', () => {
  const [b] = blocks(`${PRE}Three: Nat\n  Not defined, only said to be there.\n\n  = _\n`).slice(-1);
  assert.equal(b.kind === 'defn' && b.body, undefined);
  assert.equal(kinds(`${PRE}Three: Nat\n  = _\n`).length, 2);
});

test('the params of a constant with a quote are the ones on its head', () => {
  const b = lastTerm(`${PRE}Id<x: Nat>: Nat\n  = x\n`);
  assert.deepEqual(
    b.params.map((p) => p.name),
    ['x'],
  );
});

test('a reserved name cannot be defined: the sorts, rec and the built-in inductives', () => {
  broken('Prop: Type_0 = _\n', E.RESERVED_NAME);
  broken('rec: Type_0 = _\n', E.RESERVED_NAME);
  for (const name of ['Unit', 'Void', 'Prod']) broken(`${name}: Type_0 = _\n`, E.RESERVED_NAME);
});

test('universe levels follow the name on a head, after an underscore, and the params follow them in <…>', () => {
  const [b] = blocks('id_u<A: Sort_u>: A -> A = (x: A) => x\n').slice(-1);
  assert.equal(b.kind === 'defn' && b.levels.join(), 'u');
  assert.equal(b.kind === 'defn' && b.params.map((p) => p.name).join(), 'A');
  const [two] = blocks('id_u,v<A: Sort_u>: A -> A = (x: A) => x\n').slice(-1);
  assert.equal(two.kind === 'defn' && two.levels.join(), 'u,v');
  // Levels are on the name, so after the params they are not a head at all.
  assert.deepEqual(kinds('id<A: Sort_u>_u: A -> A = (x: A) => x\n'), ['line']);
  broken('id_u,u<>: Nat = _\n', E.DUPLICATE_PARAM);
  broken('id<>: Nat = _\n', E.BAD_DEFINITION);
});

// ---- delta reduction --------------------------------------------------------------------

const ID = `${PRE}Id<x: Nat>: Nat = x\n\n`;

/** The derivation of the last term line in `src`, reduced against what that line can see. */
function derive(src: string, limit = 12): string[] {
  const b = lastTerm(src);
  const out = [show(b.term)];
  let t = b.term;
  for (let i = 0; i < limit; i++) {
    const next = reduceOnce(t, b.delta);
    if (!next) break;
    t = next;
    out.push(show(t));
  }
  return out;
}

test('a call unfolds to the right-hand side with the arguments put in', () => {
  assert.deepEqual(derive(`${ID}= Id<Nat.zero>\n`), ['Id<Nat.zero>', 'Nat.zero']);
});

test('a constant takes its arguments all at once, not one after another', () => {
  // Done in turn, the second substitution would reach into what the first put there.
  const src = `${PRE}Swap<a: Nat, b: Nat -> Nat>: Nat = b a\n\n`;
  assert.deepEqual(derive(`${src}${probe('y: Nat, x: Nat -> Nat |- Swap<y, x>', '')}`), ['Swap<y, x>', 'x y']);
});

test('unfolding renames a binder that would catch one of the arguments', () => {
  const src = `${PRE}K<a: Nat>: Nat -> Nat = (x: Nat) => a\n\n`;
  assert.deepEqual(derive(`${src}${probe('x: Nat |- K<x>', '')}`), ['K<x>', '(x1: Nat) => x']);
});

test('a call is a redex like any other, so the leftmost and outermost goes first', () => {
  const src = `${PRE}Fst<a: Nat, b: Nat>: Nat = a\n\n`;
  assert.deepEqual(derive(`${src}${probe('z: Nat |- Fst<z, ((x: Nat) => x) z>', '')}`), [
    'Fst<z, ((x: Nat) => x) z>',
    'z',
  ]);
});

test('an axiom has no body, so it is inert and its arguments reduce instead', () => {
  const delta: Delta = { Snd: { type: N, params: [{ name: 'a', type: N }], levels: [] } };
  const t = con('Snd', [term('((x: Nat) => x) w')]);
  assert.equal(show(reduceOnce(t, delta)!), 'Snd<w>');
  assert.equal(reduceOnce(con('Snd', [v('w')]), delta), undefined);
});

// ---- the delta context ------------------------------------------------------------------

test('a definition is visible to what follows it, and to what is nested in that', () => {
  assert.deepEqual(derive(`${ID}Section\n  = Id<Nat.zero>\n`), ['Id<Nat.zero>', 'Nat.zero']);
});

test('a definition is not visible before itself, which is what rules recursion out', () => {
  broken(`${PRE}= Id<Nat.zero>\n\nId<x: Nat>: Nat = x\n`, E.UNKNOWN_CONSTANT);
  broken(`${PRE}Loop<x: Nat>: Nat = Loop<x>\n`, E.UNKNOWN_CONSTANT);
});

test('what a body defines stays in the body', () => {
  broken(`${PRE}Section\n  Id<x: Nat>: Nat = x\n\n= Id<Nat.zero>\n`, E.UNKNOWN_CONSTANT);
});

test('a call has to be given exactly as many arguments as the definition took params', () => {
  broken(`${ID}= Id<>\n`, E.BAD_TYPE);
  broken(`${ID}= Id<Nat.zero, Nat.zero>\n`, E.BAD_ARITY);
  // Those after the call are applied to what it gives, which is for the checker to judge.
  assert.deepEqual(
    lastTerm(`${ID}= Id<Nat.zero> Nat.zero\n`).term,
    app(con('Id', [con('Nat.zero', [])]), con('Nat.zero', [])),
  );
});

test('a definition that takes params has to be called, so it needs the <…> that makes one', () => {
  broken(`${ID}= Id\n`, E.CALL_NEEDS_ARGS);
});

test('prose can mention a constant that nothing defines, because prose only mentions it', () => {
  assert.deepEqual(kinds('Nothing defines @Nowhere here, and that is fine.\n'), ['line']);
});

test('a term block carries the definitions it reaches, and only those', () => {
  const src =
    `${PRE}A<x: Nat>: Nat = x\n\nB<x: Nat>: Nat = A<x>\n\nC<x: Nat>: Nat = x\n\n= B<Nat.zero>\n`;
  // `$Nat` comes with them: the browser checks what it reduces, and that needs their types.
  // The recursor `Nat.rec` is not reached, since nothing calls it, and neither is `((n: Nat) => Nat.succ n)`.
  assert.deepEqual(Object.keys(lastTerm(src).delta).sort(), ['$Nat', 'A', 'B', 'Nat.zero']);
});

test('a term line in a definition is handed the type that definition declared', () => {
  const src = `${PRE}Twice<f: Nat -> Nat, x: Nat>: Nat = f (f x)\n`;
  assert.deepEqual(lastTerm(src).expect, NI);
  assert.equal(lastTerm(`${PRE}= Nat.zero\n`).expect, undefined);
});

// ---- rendering --------------------------------------------------------------------------

test('a name is set by what it looks like: one letter is a variable, more is text', () => {
  // Trailing digits are a subscript, and so is whatever follows an underscore in a name from prose.
  assert.equal(texOfName('l1'), 'l_{1}');
  assert.equal(texOfName('lamb1'), '\\text{lamb}_{1}');
  assert.equal(texOfName('l_1'), 'l_{1}');
  assert.equal(texOfName('n'), 'n');
});

test('only a name written in prose may name a symbol, so a constant keeps its spelling', () => {
  assert.equal(texOfSymbol('lambda_1'), '\\lambda_{1}');
  assert.equal(texOfSymbol('alpha'), '\\alpha');
  // The same names inside a term or a type are the names somebody wrote, and nothing else.
  assert.equal(texOfName('lambda_1'), '\\text{lambda}_{1}');
  assert.equal(texOfName('succ', 'bold'), '\\textbf{succ}');
  assert.equal(texOfName('alpha', 'italic'), '\\textit{alpha}');
});

test('a single character is never looked up as a command, so P is a variable not a pilcrow', () => {
  assert.equal(texOfName('P'), 'P');
  assert.equal(texOfSymbol('P'), 'P');
});

test('a face adds weight or slope without changing the shape the name earned', () => {
  assert.equal(texOfName('F', 'bold'), '\\boldsymbol{F}');
  assert.equal(texOfName('Succ', 'bold'), '\\textbf{Succ}');
  assert.equal(texOfName('Nat', 'italic'), '\\textit{Nat}');
  assert.equal(texOfName('n', 'italic'), 'n');
});

test('a type is set in italics, bracketed only where the arrows would read differently', () => {
  assert.equal(texOfTerm(N), '\\textit{Nat}');
  assert.equal(texOfTerm(arrow(N, arrow(N, N))), '\\textit{Nat} \\to \\textit{Nat} \\to \\textit{Nat}');
  assert.equal(texOfTerm(arrow(NN, N)), '(\\textit{Nat} \\to \\textit{Nat}) \\to \\textit{Nat}');
  assert.equal(texOfTerm(TYPE0), '\\mathsf{Type}_{0}');
});

test('only the brackets that change the reading survive', () => {
  assert.equal(texOfTerm(term('(x: Nat) => f x')), '\\lambda x{:}\\textit{Nat}.f\\,x');
  assert.equal(texOfTerm(term('((x: Nat) => x) y')), '(\\lambda x{:}\\textit{Nat}.x)\\,y');
  assert.equal(texOfTerm(term('f (g x)')), 'f\\,(g\\,x)');
  assert.equal(texOfTerm(term('f g x')), 'f\\,g\\,x');
});

test('a call is set as its name with the levels as a subscript and the arguments in angle brackets', () => {
  assert.equal(texOfTerm(app(con('Fst', [v('x'), v('y')]), v('z'))), '{\\textbf{Fst}}\\left\\langle x,\\,y\\right\\rangle\\,z');
  assert.equal(texOfTerm(con('Fst', [])), '\\textbf{Fst}');
  assert.equal(
    texOfTerm(con('Fst', [v('x')], [lvl(0), u])),
    '{\\textbf{Fst}}_{0,\\,u}\\left\\langle x\\right\\rangle',
  );
});

// ---- universe levels ---------------------------------------------------------------------

const u: Level = { l: 'param', name: 'u' };
const w: Level = { l: 'param', name: 'w' };
const plus = (base: Level, n: number): Level => ({ l: 'add', base, n });
const max = (a: Level, b: Level): Level => ({ l: 'max', a, b });

test('levelLeq decides ≤ structurally, and conservatively where parameters are involved', () => {
  assert.ok(levelLeq(lvl(1), lvl(2)) && !levelLeq(lvl(2), lvl(1)));
  assert.ok(levelLeq(u, u));
  // A numeral below an offset: 1 ≤ u+1, but 2 ≤ u+1 does not hold at u = 0.
  assert.ok(levelLeq(lvl(1), plus(u, 1)));
  assert.ok(!levelLeq(lvl(2), plus(u, 1)));
  // The same base, offsets compared.
  assert.ok(levelLeq(plus(u, 1), plus(u, 2)));
  assert.ok(!levelLeq(plus(u, 2), plus(u, 1)));
  assert.ok(levelLeq(u, plus(u, 1)));
  assert.ok(!levelLeq(plus(u, 1), u));
  // Below either side of a max; a max below when both sides are.
  assert.ok(levelLeq(u, max(w, u)));
  assert.ok(levelLeq(max(u, lvl(1)), max(plus(u, 1), lvl(1))));
  assert.ok(!levelLeq(max(u, w), u));
  // Zero is below everything; nothing else is below an unrelated parameter.
  assert.ok(levelLeq(lvl(0), u));
  assert.ok(!levelLeq(lvl(1), u));
  assert.ok(!levelLeq(u, w));
});

test('max and imax are compared by their canonical form, not by how they were written', () => {
  const imax = (a: Level, b: Level): Level => ({ l: 'imax', a, b });
  // `+n` goes into a max, which is what makes Type_max(u, v) comparable with Type_u.
  assert.ok(levelLeq(plus(u, 1), plus(max(u, w), 1)));
  assert.ok(levelLeq(plus(w, 1), plus(max(u, w), 1)));
  assert.ok(levelEq(plus(max(u, w), 1), max(plus(u, 1), plus(w, 1))));
  // Order, nesting and repeats do not matter, and an operand below another is dropped.
  assert.ok(levelEq(max(u, w), max(w, u)));
  assert.ok(levelEq(max(u, max(w, u)), max(u, w)));
  assert.ok(levelEq(max(u, plus(u, 1)), plus(u, 1)));
  assert.ok(levelEq(max(lvl(0), u), u));
  // imax is a max once its second argument is a Type, and is not before.
  assert.ok(levelEq(imax(u, plus(w, 1)), max(u, plus(w, 1))));
  assert.ok(levelEq(imax(u, lvl(0)), lvl(0)));
  assert.ok(levelEq(imax(lvl(0), w), w));
  assert.ok(levelEq(imax(u, u), u));
  assert.ok(!levelEq(imax(u, w), max(u, w)));
  assert.ok(levelLeq(imax(u, w), max(u, w)));
  assert.ok(!levelLeq(max(u, w), imax(u, w)));
  assert.ok(levelLeq(w, imax(u, w)));
  // `+1` does not go into an imax, since imax(u, w) + 1 is not imax(u, w + 1) when w is 0.
  assert.ok(!levelEq(plus(imax(u, w), 1), imax(u, plus(w, 1))));
});

test('levelNeverZero says which Sort-levels are certainly a Type', () => {
  assert.ok(levelNeverZero(lvl(1)));
  assert.ok(!levelNeverZero(lvl(0)));
  assert.ok(!levelNeverZero(u));
  assert.ok(levelNeverZero(plus(u, 1)));
  assert.ok(levelNeverZero(max(u, lvl(1))));
  assert.ok(!levelNeverZero(max(u, w)));
  assert.ok(levelNeverZero({ l: 'imax', a: u, b: lvl(1) }));
  assert.ok(!levelNeverZero({ l: 'imax', a: lvl(1), b: u }));
});

test('max and imax are the level operators, written with their levels in brackets', () => {
  const lv = (src: string) => {
    const s = term(src);
    assert.equal(s.t, 'sort');
    return s.t === 'sort' ? s.level : undefined;
  };
  assert.deepEqual(lv('Sort_max<1, u>'), max(lvl(1), u));
  assert.deepEqual(lv('Sort_imax<u, w>'), { l: 'imax', a: u, b: w });
  fails('Sort_max<1>', E.BAD_TYPE);
  fails('Sort_max 1, 2', E.BAD_TYPE);
  fails('Sort_max<1,2,3>', E.BAD_TYPE);
});

// ---- weak, form, conv ----------------------------------------------------------------

test('(weak) contracts a head redex and leaves everything under a binder alone', () => {
  // Strong reduction would go under the binder; weak must not.
  const under = term('(x: Nat) => ((y: Nat) => y) x');
  assert.equal(weakOnce(under), undefined);
  assert.ok(reduceOnce(under));
  // A head redex is contracted, and the argument is not touched.
  const head = term('((x: Nat) => (y: Nat) => y) (((z: Nat) => z) w)');
  assert.equal(show(weak(head)), '(y: Nat) => y');
});

test('(form) matches outer constructors and hands the pieces back as goals', () => {
  const a = arrow(N, N);
  const b = arrow(N, base('B'));
  const goals = form(a, b);
  assert.ok(goals);
  assert.equal(goals!.length, 2);
  assert.ok(sameTerm(goals![0].a, N));
  assert.ok(sameTerm(goals![1].b, base('B')));
  assert.equal(form(a, N), undefined);
});

test('(conv) identifies a redex with what it reduces to, without needing a full normal form', () => {
  const id = lam('X', TYPE0, v('X'));
  assert.ok(conv(app(id, N), N));
  assert.ok(conv(app(id, arrow(N, N)), arrow(N, N)));
  assert.ok(!conv(app(id, N), base('B')));
  // Alpha still holds without any reduction.
  assert.ok(conv(all('X', arrow(v('X'), v('X'))), all('Y', arrow(v('Y'), v('Y')))));
});
