import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScroll } from '../scroll/parse';
import { showCode, showRaw } from '../scroll/print';
import { renderHtml } from '../scroll/render';
import { app, arrow, lam, pi, v, TYPE0 } from '../scroll/term';

const N = v('Nat');

test('raw is the input grammar', () => {
  assert.equal(showRaw(lam('x', N, app(v('f'), v('x')))), '\\x : Nat f x');
  assert.equal(showRaw(pi('x', N, v('B'))), 'Nat -> B');
  assert.equal(showRaw(pi('X', TYPE0, arrow(v('X'), v('X')))), '&X : Type<0> X -> X');
});

test('code reads binders as C++/JS arrows', () => {
  assert.equal(showCode(lam('x', N, app(v('f'), v('x')))), '(Nat x) => { f(x) }');
  assert.equal(showCode(pi('x', N, v('B'))), 'Nat -> B');
  assert.equal(showCode(pi('X', TYPE0, arrow(v('X'), v('X')))), '(Type<0> X) -> { X -> X }');
  assert.equal(showCode(app(app(v('f'), v('x')), v('y'))), 'f(x)(y)');
});

test('a termline is rendered in raw, code and math at once', () => {
  const html = renderHtml(parseScroll('$Nat : Type<0>\n  @Nat.zero : $Nat\n\n= @Nat.zero()\n')).html;
  assert.match(html, /term-view-raw/);
  assert.match(html, /term-view-code/);
  assert.match(html, /term-view-math/);
  assert.match(html, /<blockquote class="term-view term-view-raw/);
  assert.match(html, /derivation-code/);
  assert.match(html, /zero\(\)/); // code reading drops the @
  assert.match(html, /@Nat\.zero\(\)/); // raw keeps it
  assert.match(html, /term-focus/); // active subterm on the left
});

test('prose sigils follow the term view: raw keeps them, & is highlighted, \\ splits', () => {
  const html = renderHtml(parseScroll('See @Nat and #here and \\alpha and &code.\n')).html;
  assert.match(html, /prose-sigil/);
  assert.match(html, /prose-focus/);
  assert.match(html, /term-view-raw"><strong>@Nat<\/strong>/);
  assert.match(html, /term-view-raw"><u>#here<\/u>/);
  assert.match(html, /term-view-raw">\\alpha</);
  assert.match(html, /prose-focus">&amp;code<\/span>/);
  assert.match(html, /<code>alpha<\/code>/); // code view for \
});

test('partial former application with levels stays juxtaposition so raw round-trips', () => {
  const src =
    '$Nat : Type<0>\n  @Nat.zero : $Nat\n  @Nat.succ : $Nat -> $Nat\n\n' +
    '$Vec<u> (A : Type<u>) : $Nat -> Type<u>\n' +
    '  @Vec.nil : $Vec<u>(A, @Nat.zero())\n' +
    '  @Vec.cons : A -> &n : $Nat $Vec<u>(A, n) -> $Vec<u>(A, @Nat.succ() n)\n\n' +
    'f : ($Vec<0> Nat -> Type<0>) -> Nat = f\n';
  const html = renderHtml(parseScroll(src)).html;
  // Raw derivation must not print the unparseable `$Vec<0>(Nat)` for a 1-of-2 application.
  assert.doesNotMatch(html, /\$Vec&lt;0&gt;\(Nat\)/);
  assert.match(html, /\$Vec&lt;0&gt; Nat/);
  // Inductive math head carries its parameter `(A : Type_u)`.
  assert.match(html, /class="term-view term-view-math definition-head"[^>]*>.*A.*Type/);
});
