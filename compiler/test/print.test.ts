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
  const html = renderHtml(parseScroll('@Nat : Type<0>\n\n@zero : Nat\n\n= @zero()\n')).html;
  assert.match(html, /term-view-raw/);
  assert.match(html, /term-view-code/);
  assert.match(html, /term-view-math/);
  assert.match(html, /<blockquote class="term-view term-view-raw/);
  assert.match(html, /derivation-code/);
  assert.match(html, /zero\(\)/); // code reading drops the @
  assert.match(html, /@zero\(\)/); // raw keeps it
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
