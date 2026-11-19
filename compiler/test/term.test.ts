import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../scroll/ast';
import { E } from '../scroll/errors';
import { parseScroll } from '../scroll/parse';
import { con, freeVars, parseTerm, reduceOnce, size, subst, v, type Term } from '../scroll/term';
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
    case 'const':
      return `@${t.name}(${t.args.map((a) => show(a)).join(', ')})`;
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

test('a term is names, brackets, application, binders and calls, and nothing else', () => {
  fails('x + y', E.NOT_A_TERM);
  fails(':emph', E.NOT_A_TERM);
  fails('#under', E.NOT_A_TERM);
  // A comma only separates arguments, so outside a call there is nothing for it to separate.
  fails('x, y', E.NOT_A_TERM);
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

// ---- definitions ------------------------------------------------------------------------

/** Every term block in a document, in the order they appear, whatever they are nested in. */
function termBlocks(bs: Block[]): Extract<Block, { kind: 'term' }>[] {
  return bs.flatMap((b) => {
    if (b.kind === 'term') return [b];
    if (b.kind === 'heading' || b.kind === 'quote' || b.kind === 'defn') return termBlocks(b.children);
    if (b.kind === 'list') return b.items.flatMap((it) => termBlocks(it.children));
    return [];
  });
}

/** The derivation of the last term line in `src`, reduced against what that line can see. */
function derive(src: string, limit = 12): string[] {
  const block = termBlocks(blocks(src)).at(-1)!;
  const out = [show(block.term)];
  let t = block.term;
  for (let i = 0; i < limit; i++) {
    const next = reduceOnce(t, block.delta);
    if (!next) break;
    t = next;
    out.push(show(t));
  }
  return out;
}

const broken = (src: string, code: string) =>
  assert.throws(() => parseScroll(src), (e: { code?: string }) => e.code === code, src);

const IDENTITY = '@Id(x)\n  = x\n';

test('a name with brackets and a body below it is a definition', () => {
  const [b] = blocks(IDENTITY);
  assert.equal(b.kind, 'defn');
  assert.ok(b.kind === 'defn' && b.body);
  assert.equal(b.kind === 'defn' && show(b.body!), 'x');
  assert.deepEqual(b.kind === 'defn' && b.params, ['x']);
});

test('a definition takes only names, and nothing else belongs on its head', () => {
  broken('@Bad(\\x x)\n  = x\n', E.BAD_DEFINITION);
  broken('@Bad(x, x)\n  = x\n', E.BAD_DEFINITION);
  broken('@Bad(x) and more\n  = x\n', E.BAD_DEFINITION);
  broken('@Bad (x)\n  = x\n', E.BAD_DEFINITION);
});

test('a definition and its body are one thing, so a blank line between them is not one', () => {
  broken('@Id(x)\n\n  = x\n', E.BAD_DEFINITION);
});

test('prose can sit beside the term that defines the constant', () => {
  const src = '@Id(x)\n  The one that gives back what it was given.\n\n  = x\n';
  const [b] = blocks(src);
  assert.equal(b.kind === 'defn' && b.children.length, 2);
  assert.equal(b.kind === 'defn' && show(b.body!), 'x');
});

test('which of two terms defines the constant is unclear, so two is not allowed', () => {
  broken('@Id(x)\n  = x\n  = \\y y\n', E.TOO_MANY_TERMS);
});

test('a call unfolds to the right-hand side with the arguments put in', () => {
  assert.deepEqual(derive(`${IDENTITY}\n= @Id(y)\n`), ['@Id(y)', 'y']);
});

test('a constant takes its arguments all at once, not one after another', () => {
  // Done in turn, the second substitution would reach into what the first put there and
  // give `x x`. Together, the two names swap.
  const src = '@Swap(a, b)\n  = b a\n\n= @Swap(y, x)\n';
  assert.deepEqual(derive(src), ['@Swap(y, x)', 'x y']);
});

test('unfolding renames a binder that would catch one of the arguments', () => {
  const src = '@K(a)\n  = \\x a\n\n= @K(x)\n';
  assert.deepEqual(derive(src), ['@K(x)', '\\x_1.x']);
});

test('a constant takes no arguments as readily as it takes some', () => {
  const src = '@True()\n  = \\a \\b a\n\n= @True() p q\n';
  assert.deepEqual(derive(src, 3), ['@True() p q', '(\\a.\\b.a) p q', '(\\b.p) q', 'p']);
});

test('a call is a redex like any other, so the leftmost and outermost goes first', () => {
  // The constant unfolds before anything in its own argument is touched.
  const src = '@Fst(a, b)\n  = a\n\n= @Fst(z, (\\x x) w)\n';
  assert.deepEqual(derive(src), ['@Fst(z, (\\x.x) w)', 'z']);
});

test('what a call cannot unfold to, it reduces inside of instead', () => {
  // A term line can never reach this, because a name it cannot unfold is an error there.
  // The browser is handed Δ as data, though, so a call with nothing to unfold to has to
  // behave like a free variable rather than stop the derivation.
  const t = con('Snd', [term('(\\x x) w')]);
  assert.equal(show(reduceOnce(t, {})!), '@Snd(w)');
  assert.equal(reduceOnce(con('Snd', [v('w')]), {}), undefined);
});

// ---- the delta context ------------------------------------------------------------------

test('a definition is visible to what follows it, and to what is nested in that', () => {
  assert.deepEqual(derive(`${IDENTITY}\nSection\n  = @Id(y)\n`), ['@Id(y)', 'y']);
});

test('a definition is not visible before itself, which is what rules recursion out', () => {
  broken('= @Id(y)\n\n@Id(x)\n  = x\n', E.UNKNOWN_CONSTANT);
  broken('@Loop(x)\n  = @Loop(x)\n', E.UNKNOWN_CONSTANT);
});

test('what a body defines stays in the body', () => {
  broken('Section\n  @Id(x)\n    = x\n\n= @Id(y)\n', E.UNKNOWN_CONSTANT);
});

test('a body with no term in it describes a constant that nothing defines', () => {
  const src = '@Id(x)\n  Only prose in here.\n';
  const [b] = blocks(src);
  assert.equal(b.kind === 'defn' && b.body, undefined);
  broken(`${src}\n= @Id(y)\n`, E.UNKNOWN_CONSTANT);
});

test('a call has to be given as many arguments as the definition took names', () => {
  broken(`${IDENTITY}\n= @Id(y, z)\n`, E.BAD_ARITY);
  broken(`${IDENTITY}\n= @Id()\n`, E.BAD_ARITY);
});

test('a name in a term is a call, so it needs the brackets that make it one', () => {
  broken(`${IDENTITY}\n= @Id y\n`, E.CALL_NEEDS_ARGS);
});

test('prose can mention a constant that nothing defines, because prose only mentions it', () => {
  assert.deepEqual(kinds('Nothing defines @Nowhere here, and that is fine.\n'), ['line']);
  assert.deepEqual(kinds('@Nowhere(x) is only a mention without a body.\n'), ['line']);
});

test('a term block carries the definitions it reaches, and only those', () => {
  const src = '@A(x)\n  = x\n\n@B(x)\n  = @A(x)\n\n@C(x)\n  = x\n\n= @B(y)\n';
  const [block] = termBlocks(blocks(src)).slice(-1);
  assert.deepEqual(Object.keys(block.delta).sort(), ['A', 'B']);
});

test('a call is self-delimiting, so it is set without brackets around it', () => {
  const src = '@Fst(a, b)\n  = a\n\n= @Fst(\\x x, y) z\n';
  const block = termBlocks(blocks(src)).at(-1)!;
  assert.equal(texOfTerm(block.term), '\\textbf{Fst}(\\lambda x.x,\\,y)\\,z');
});

test('a constant is set by the same rule as any other name, in bold', () => {
  // Bold is the weight `@name` already has in prose; the shape is the variable's shape.
  assert.equal(texOfTerm(con('F', [v('x')])), '\\boldsymbol{F}(x)');
  assert.equal(texOfTerm(con('Succ_0', [])), '\\textbf{Succ}_{\\boldsymbol{0}}()');
  assert.equal(texOfName('Succ_0'), '\\text{Succ}_{0}');
});

test('a constant named after a command is that symbol, in bold', () => {
  assert.equal(texOfName('alpha', true), '\\boldsymbol{\\alpha}');
});
