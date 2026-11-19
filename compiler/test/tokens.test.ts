import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tokenize } from '../scroll/tokens';

/** `kind:value` per token, which is all the renderer ever looks at. */
const toks = (line: string) => tokenize(line, 1).map((t) => `${t.kind}:${t.value}`);

// ---- sigils -----------------------------------------------------------------------------

test('each sigil needs an identifier directly after it', () => {
  assert.deepEqual(toks('@Con :emph #under \\n'), [
    'const:Con',
    'emph:emph',
    'underline:under',
    'lambda:n',
  ]);
});

test('a sigil with no identifier after it is plain text', () => {
  assert.deepEqual(toks('# hash'), ['text:#', 'iden:hash']);
  assert.deepEqual(toks('@ at'), ['text:@', 'iden:at']);
  assert.deepEqual(toks('cost: 4'), ['iden:cost', 'text::', 'iden:4']);
});

test('a sigil only takes the identifier it touches', () => {
  assert.deepEqual(toks('@ Sum'), ['text:@', 'iden:Sum']);
  assert.deepEqual(toks('@Sum more'), ['const:Sum', 'iden:more']);
});

test('a colon at the end of a line is punctuation, so prose needs no escape for it', () => {
  assert.deepEqual(toks('as follows:'), ['iden:as', 'iden:follows', 'text::']);
});

// ---- escapes ----------------------------------------------------------------------------

test('a backslash escapes any character that cannot start an identifier', () => {
  for (const [source, value] of [
    ['\\@', '@'],
    ['\\:', ':'],
    ['\\#', '#'],
    ['\\(', '('],
    ['\\\\', '\\'],
    ['\\{', '{'],
  ]) {
    assert.deepEqual(toks(source), [`text:${value}`], source);
  }
});

test('a backslash before an identifier is a lambda, not an escape', () => {
  assert.deepEqual(toks('\\alpha'), ['lambda:alpha']);
  assert.deepEqual(toks('\\\\alpha'), ['text:\\', 'iden:alpha']);
});

test('a trailing backslash has nothing to escape, so it is text', () => {
  assert.deepEqual(toks('end \\'), ['iden:end', 'text:\\']);
});

// ---- text -------------------------------------------------------------------------------

test('nothing but the five sigils carries meaning, so markdown is literal text', () => {
  assert.deepEqual(toks('**b**'), ['text:**', 'iden:b', 'text:**']);
  assert.deepEqual(toks('- a'), ['text:-', 'iden:a']);
  assert.deepEqual(toks('> q'), ['text:>', 'iden:q']);
  assert.deepEqual(toks('1. x'), ['iden:1', 'text:.', 'iden:x']);
});

test('a term needs brackets and an equals, so those three are tokens of their own', () => {
  assert.deepEqual(toks('(a)=b'), ['open:(', 'iden:a', 'close:)', 'eq:=', 'iden:b']);
});

test('braces and semicolons stay ordinary text', () => {
  // A run of characters that are none of them a sigil or an identifier is one text token.
  assert.deepEqual(toks('{a};-b'), ['text:{', 'iden:a', 'text:};-', 'iden:b']);
});

test('a comma is structural, because a call separates its arguments with one', () => {
  assert.deepEqual(toks('@F(x, y)'), [
    'const:F',
    'open:(',
    'iden:x',
    'comma:,',
    'iden:y',
    'close:)',
  ]);
});

test('identifiers are letters, digits and underscore, as specified', () => {
  assert.deepEqual(toks('_a1 2'), ['iden:_a1', 'iden:2']);
  assert.deepEqual(toks('a+b'), ['iden:a', 'text:+', 'iden:b']);
});

// ---- positions --------------------------------------------------------------------------

test('a token keeps the spacing in front of it, so a line reads back as written', () => {
  const ts = tokenize('a   b', 1);
  assert.deepEqual(
    ts.map((t) => t.pre),
    ['', '   '],
  );
});

test('offsets are absolute in the line, so indentation does not shift a column', () => {
  const [t] = tokenize('    @Sum', 1, 4);
  assert.deepEqual([t.start, t.end, t.raw], [4, 8, '@Sum']);
});
