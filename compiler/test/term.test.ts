import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../scroll/ast';
import { E } from '../scroll/errors';
import { parseScroll } from '../scroll/parse';
import { freeVars, parseTerm, reduceOnce, size, subst, v, type Term } from '../scroll/term';
import { texOfName, texOfTerm } from '../scroll/tex';
import { tokenize } from '../scroll/tokens';

/** Parse a term the way a `=` line does, but without needing the line. */
const term = (src: string): Term => parseTerm(tokenize(src, 1));

/** A term as plain lambda notation, so a test can say what it means in one line. */
function show(t: Term, prec = 0): string {
  switch (t.t) {
    case 'var':
      return t.name;
    case 'lam': {
      const s = `\\${t.param}.${show(t.body)}`;
      return prec > 0 ? `(${s})` : s;
    }
    case 'app': {
      const s = `${show(t.fn, 1)} ${show(t.arg, 2)}`;
      return prec > 1 ? `(${s})` : s;
    }
  }
}

const parsed = (src: string) => show(term(src));

/** Every step of the derivation of `src`, the original first, stopping after `limit`. */
function steps(src: string, limit = 12): string[] {
  const out = [show(term(src))];
  let t = term(src);
  for (let i = 0; i < limit; i++) {
    const next = reduceOnce(t);
    if (!next) break;
    t = next;
    out.push(show(t));
  }
  return out;
}

const normal = (src: string) => steps(src).at(-1);

function fails(src: string, code: string) {
  assert.throws(() => term(src), (e: { code?: string }) => e.code === code, src);
}

// ---- the grammar ------------------------------------------------------------------------

test('application associates to the left', () => {
  assert.equal(parsed('f g x'), 'f g x');
  assert.equal(show(term('f g x'), 2), '(f g x)');
  assert.equal(parsed('f (g x)'), 'f (g x)');
});

test("a binder's body is the rest of its context, so it runs as far right as it can", () => {
  assert.equal(parsed('\\x f x'), '\\x.f x');
  assert.equal(parsed('(\\x f) x'), '(\\x.f) x');
  assert.equal(parsed('\\x \\y x y'), '\\x.\\y.x y');
});

test('brackets around one term are only brackets', () => {
  assert.equal(parsed('((x))'), 'x');
  assert.equal(parsed('(\\x x) y'), '(\\x.x) y');
});

test('a term is names, brackets, application and binders, and nothing else', () => {
  fails('@code', E.NOT_A_TERM);
  fails('x + y', E.NOT_A_TERM);
  fails(':emph', E.NOT_A_TERM);
});

test('a bracket with no term in it, and a binder with no body, are both empty', () => {
  fails('()', E.EMPTY_TERM);
  fails('\\x', E.EMPTY_TERM);
  fails('f ()', E.EMPTY_TERM);
});

test('an unmatched bracket is reported from the side that has no partner', () => {
  fails('(f x', E.UNCLOSED_GROUP);
  fails('f x)', E.UNEXPECTED_CLOSE);
});

// ---- substitution -----------------------------------------------------------------------

test('free variables are the ones no binder above them accounts for', () => {
  assert.deepEqual([...freeVars(term('\\x f x y'))], ['f', 'y']);
  assert.deepEqual([...freeVars(term('\\x \\y x y'))], []);
});

test('substitution replaces the free occurrences and leaves a shadowed name alone', () => {
  assert.equal(show(subst(term('f x'), 'x', v('y'))), 'f y');
  assert.equal(show(subst(term('\\x x'), 'x', v('y'))), '\\x.x');
});

test('a binder that would capture the argument is renamed first', () => {
  // The `y` being substituted in is free, so the binder `y` cannot be allowed to catch it.
  assert.equal(show(subst(term('\\y x'), 'x', v('y'))), '\\y_1.y');
  assert.equal(normal('(\\x \\y x) y'), '\\y_1.y');
});

test('renaming reuses the name it came from, counting up rather than piling suffixes on', () => {
  assert.equal(show(subst(term('\\y_1 x'), 'x', v('y_1'))), '\\y_2.y_1');
});

test('nothing is renamed when nothing would be captured', () => {
  assert.equal(normal('(\\x \\y x) z'), '\\y.z');
});

// ---- reduction --------------------------------------------------------------------------

test('a term with no redex is already in normal form', () => {
  assert.equal(reduceOnce(term('\\x f x')), undefined);
  assert.equal(reduceOnce(term('f g x')), undefined);
});

test('one step at a time, leftmost and outermost first', () => {
  assert.deepEqual(steps('(\\f \\x f (f x)) (\\y y) z'), [
    '(\\f.\\x.f (f x)) (\\y.y) z',
    '(\\x.(\\y.y) ((\\y.y) x)) z',
    '(\\y.y) ((\\y.y) z)',
    '(\\y.y) z',
    'z',
  ]);
});

test('reduction goes under a binder too, so a normal form really is one', () => {
  assert.deepEqual(steps('\\x (\\y y) x'), ['\\x.(\\y.y) x', '\\x.x']);
});

test('the outermost redex is taken first, which is what finds a normal form when one exists', () => {
  // The argument diverges, but normal order never looks at it, so this terminates.
  assert.deepEqual(steps('(\\x \\y y) ((\\x x x) (\\x x x))', 3), ['(\\x.\\y.y) ((\\x.x x) (\\x.x x))', '\\y.y']);
});

test('a term with no normal form keeps reducing to itself, at a constant size', () => {
  const omega = steps('(\\x x x) (\\x x x)', 5);
  assert.equal(omega.length, 6);
  assert.equal(new Set(omega).size, 1);
});

test('a term can grow without bound, which is what the browser watches the size for', () => {
  // Church 3 cubed is 3^27, so this neither terminates nor stays small. It is the case the
  // size guard exists for: the step count is harmless, the width of each term is not.
  const three = '(\\f \\x f (f (f x)))';
  let t = term(`${three} ${three} ${three}`);
  const first = size(t);
  let largest = first;
  for (let i = 0; i < 200; i++) {
    const next = reduceOnce(t);
    assert.ok(next, 'should still have a redex');
    t = next;
    largest = Math.max(largest, size(t));
  }
  assert.ok(largest > first * 20, `grew from ${first} to ${largest}`);
});

// ---- rendering --------------------------------------------------------------------------

test('a name is set by what it looks like: a letter, a command, or text', () => {
  assert.equal(texOfName('l_1'), 'l_{1}');
  assert.equal(texOfName('lambda_1'), '\\lambda_{1}');
  assert.equal(texOfName('lamb_1'), '\\text{lamb}_{1}');
  assert.equal(texOfName('n'), 'n');
  assert.equal(texOfName('alpha'), '\\alpha');
});

test('a single character is never looked up as a command, so P is a variable not a pilcrow', () => {
  assert.equal(texOfName('P'), 'P');
});

test('only the brackets that change the reading survive', () => {
  assert.equal(texOfTerm(term('\\x f x')), '\\lambda x.f\\,x');
  assert.equal(texOfTerm(term('(\\x x) y')), '(\\lambda x.x)\\,y');
  assert.equal(texOfTerm(term('f (g x)')), 'f\\,(g\\,x)');
  assert.equal(texOfTerm(term('f g x')), 'f\\,g\\,x');
  assert.equal(texOfTerm(term('((f) (g))')), 'f\\,g');
});

// ---- the block --------------------------------------------------------------------------

const blocks = (src: string): Block[] => parseScroll(src).blocks;
const kinds = (src: string) => blocks(src).map((b) => b.kind);

test('a line opening with = is a term block', () => {
  const [b] = blocks('= \\x x\n');
  assert.equal(b.kind, 'term');
  assert.equal(b.kind === 'term' && show(b.term), '\\x.x');
});

test('a term is not prose, so it ends the run it lands in rather than joining it', () => {
  assert.deepEqual(kinds('one\ntwo\n= x\nthree\nfour\n'), ['list', 'term', 'list']);
  assert.deepEqual(kinds('one\n= x\n'), ['line', 'term']);
});

test('a term ends with its line, so nothing under it can be its body', () => {
  assert.throws(
    () => parseScroll('= \\x x\n  more\n'),
    (e: { code?: string }) => e.code === E.UNEXPECTED_INDENT,
  );
});

test('a term line still needs a term on it', () => {
  assert.throws(() => parseScroll('=\n'), (e: { code?: string }) => e.code === E.EMPTY_TERM);
});

test('an escaped equals is prose, which is how a line can start with one', () => {
  assert.deepEqual(kinds('\\= x\n'), ['line']);
});
