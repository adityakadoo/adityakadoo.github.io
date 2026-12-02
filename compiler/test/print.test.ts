import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScroll } from '../scroll/parse';
import { showCode, showRaw } from '../scroll/print';
import { renderHtml } from '../scroll/render';
import { texOfKeyword, texOfLevel, texOfName, texOfTerm } from '../scroll/tex';
import { app, arrow, con, lam, lvl, pi, v, TYPE0, type Term } from '../scroll/term';

const N = v('Nat');

/** The page's HTML with the keyword spans taken off, so a pattern reads the text. */
const unkw = (html: string) => html.replace(/<span class="kw">([^<]*)<\/span>/g, '$1');

test('raw is the input grammar', () => {
  assert.equal(showRaw(lam('x', N, app(v('f'), v('x')))), '(x: Nat) => f x');
  assert.equal(showRaw(pi('x', N, v('B'))), 'Nat -> B');
  assert.equal(showRaw(pi('X', TYPE0, arrow(v('X'), v('X')))), '(X: Type_0) -> X -> X');
  assert.equal(showRaw(app(v('f'), app(v('g'), v('x')))), 'f (g x)');
  assert.equal(showRaw(app(lam('x', N, v('x')), v('y'))), '((x: Nat) => x) y');
  // A call has its levels after an underscore and its arguments in one <…>.
  assert.equal(showRaw(con('id', [v('x')], [lvl(1)])), 'id_1<x>');
  assert.equal(showRaw(con('id', [v('x')], [lvl(1), lvl(0)])), 'id_1,0<x>');
  assert.equal(showRaw(app(con('$Vec', [], [lvl(0)]), N)), 'Vec_0<Nat>');
});

test('raw and code write constructor calls as plain applications, so that they read back', () => {
  const zero = con('Nat.zero', []);
  const succ = (x: Term) => app(con('Nat.succ', []), x);
  assert.equal(showRaw(succ(succ(zero))), 'Nat.succ (Nat.succ Nat.zero)');
  assert.equal(showCode(succ(zero)), 'Nat.succ(Nat.zero)');
  assert.equal(showRaw(app(v('f'), succ(zero))), 'f (Nat.succ Nat.zero)');
  assert.equal(showRaw(con('Vec.nil', [], [lvl(0)])), 'Vec.nil_0');
});

test('a member and a recursor are written on their receiver, with the rest as arguments', () => {
  const src =
    'Nat: Type_0\n  zero = _\n  succ: Nat -> Nat = _\n' +
    '  add: Nat -> Nat -> Nat = (x: Nat) => (y: Nat) => x.rec<Nat => Nat, y, (k: Nat) => (ih: Nat) => succ ih>\n\n' +
    '= (a: Nat) => (b: Nat) => a.add b\n';
  const html = unkw(renderHtml(parseScroll(src)).html);
  assert.match(html, /\(a: Nat\) =&gt; \(b: Nat\) =&gt; a\.add b/);
  assert.match(html, /x\.rec&lt;Nat =&gt; Nat, y,/);
  // The special identifiers have a font of their own in maths, not a subscript.
});

test('the special identifiers are set in a font of their own in maths, not as subscripts', () => {
  assert.equal(texOfKeyword('rec'), '\\mathsf{rec}');
  assert.equal(texOfKeyword('Prop'), '\\mathsf{Prop}');
  assert.equal(texOfLevel({ l: 'max', a: lvl(1), b: { l: 'param', name: 'u' } }), '\\mathsf{max}(1, u)');
  assert.ok(!texOfTerm(con('Nat.rec', [v('x')], [lvl(1)])).includes('_{rec}'));
});

test('in maths the levels are a subscript and the params are set between angle brackets', () => {
  const zero = con('Nat.zero', []);
  const succ = (x: Term) => app(con('Nat.succ', []), x);
  assert.equal(texOfTerm(succ(succ(zero))), '\\textbf{succ}\\,(\\textbf{succ}\\,\\textbf{zero})');
  assert.equal(texOfTerm(con('id', [v('x')], [lvl(1)])), '{\\textbf{id}}_{1}\\left\\langle x\\right\\rangle');
  assert.equal(texOfTerm(app(v('f'), v('x'))), 'f\\,x');
  assert.equal(
    texOfTerm(app(con('Vec.nil', [], [lvl(0)]), N)),
    '{\\textbf{Vec.nil}}_{0}\\,\\textit{Nat}',
  );
});

test('code reads binders as C++/JS arrows', () => {
  assert.equal(showCode(lam('x', N, app(v('f'), v('x')))), '(Nat x) => { f(x) }');
  assert.equal(showCode(pi('x', N, v('B'))), 'Nat -> B');
  assert.equal(showCode(pi('X', TYPE0, arrow(v('X'), v('X')))), '(Type_0 X) -> { X -> X }');
  assert.equal(showCode(app(app(v('f'), v('x')), v('y'))), 'f(x)(y)');
  assert.equal(showCode(con('id', [v('x')], [lvl(1)])), 'id_1<x>');
});

test('a termline is rendered in raw, code and math at once', () => {
  const html = unkw(renderHtml(parseScroll('Nat: Type_0\n  zero = _\n\n= Nat.zero\n')).html);
  assert.match(html, /term-view-raw/);
  assert.match(html, /term-view-code/);
  assert.match(html, /term-view-math/);
  assert.match(html, /<blockquote class="term-view term-view-raw/);
  assert.match(html, /derivation-code/);
  assert.match(html, /Nat\.zero/); // a name is written the same in every reading
  assert.match(html, /term-focus/); // active subterm on the left
});

test('prose sigils follow the term view: raw keeps them, & is highlighted, \\ splits', () => {
  const html = unkw(renderHtml(parseScroll('See @Nat and #here and \\alpha and &code.\n')).html);
  assert.match(html, /prose-sigil/);
  assert.match(html, /prose-focus/);
  assert.match(html, /term-view-raw"><strong>@Nat<\/strong>/);
  assert.match(html, /term-view-raw"><u>#here<\/u>/);
  assert.match(html, /term-view-raw">\\alpha</);
  assert.match(html, /prose-focus">&amp;code<\/span>/);
  assert.match(html, /<code>alpha<\/code>/); // code view for \
});

test('a former is written as one call, so raw round-trips and each view has its own head', () => {
  const src =
    'Nat: Type_0\n  zero = _\n  succ: Nat -> Nat = _\n\n' +
    'Vec_u<A: Type_u>: Nat -> Type_u\n' +
    '  nil: Vec_u<A> Nat.zero = _\n' +
    '  cons: A -> (n: Nat) -> Vec_u<A> n -> Vec_u<A> (Nat.succ n) = _\n\n' +
    '= (f: Vec_0<Nat> Nat.zero -> Nat) => f\n';
  const html = unkw(renderHtml(parseScroll(src)).html);
  // The raw term and head are as written; the code head puts the type in front.
  assert.match(html, /\(f: Vec_0&lt;Nat, zero&gt; -&gt; Nat\) =&gt; f/);
  assert.match(html, /<code>Vec_u&lt;A: Type_u&gt;: Nat -&gt; Type_u<\/code>/);
  assert.match(html, /<code>Nat -&gt; Type_u Vec_u&lt;Type_u A&gt;<\/code>/);
  // Math puts the levels in a subscript and the params between angle brackets.
  assert.match(html, /class="term-view term-view-math definition-head"[^>]*>.*Vec.*⟨.*A.*Type/);
});

test('a constructor and a member are headed by their own name', () => {
  const src = 'Nat: Type_0\n  zero = _\n  succ: Nat -> Nat = _\n';
  const html = unkw(renderHtml(parseScroll(src)).html);
  assert.match(html, /<code>succ: Nat -&gt; Nat<\/code>/);
  assert.ok(!html.includes('<code>Nat.succ:'));
});

test('a definition head is shown with its levels and params in three views', () => {
  const src = 'Nat: Type_0 = _\n\nconst_u<A: Type_u, x: A>: A = x\n';
  const html = unkw(renderHtml(parseScroll(src)).html);
  assert.match(html, /<code>const_u&lt;A: Type_u, x: A&gt;: A<\/code>/);
  assert.match(html, /<code>A const_u&lt;Type_u A, A x&gt;<\/code>/);
});
