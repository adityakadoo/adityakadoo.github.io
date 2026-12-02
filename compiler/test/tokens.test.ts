import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tokenize } from '../scroll/tokens';

/** `kind:value` per token, which is all the renderer ever looks at. */
const toks = (line: string) => tokenize(line, 1).map((t) => `${t.kind}:${t.value}`);

// ---- sigils -----------------------------------------------------------------------------

test('each sigil needs an identifier directly after it', () => {
  assert.deepEqual(toks('@Con #under \\n &X $Nat'), [
    'const:Con',
    'underline:under',
    'lambda:n',
    'all:X',
    'ind:Nat',
  ]);
});

test('a dotted member folds into the constant name with no space before the dot', () => {
  assert.deepEqual(toks('@Nat.zero'), ['const:Nat.zero']);
  assert.deepEqual(toks('@Nat.succ()'), ['const:Nat.succ', 'open:(', 'close:)']);
  // A space breaks the fold: `@Nat` then text `.` then `zero`.
  assert.deepEqual(toks('@Nat .zero'), ['const:Nat', 'text:.', 'iden:zero']);
  // Every member folds in: `const : "@" iden member*`.
  assert.deepEqual(toks('@A.b.c'), ['const:A.b.c']);
  // After anything but a constant the dot stays text, for the parser to read as a member call.
  assert.deepEqual(toks('a.Add(b)'), ['iden:a', 'text:.', 'iden:Add', 'open:(', 'iden:b', 'close:)']);
});

test('dollar escapes like other non-identifier characters', () => {
  assert.deepEqual(toks('\\$Nat'), ['text:$', 'iden:Nat']);
});

test('an ampersand is a sigil, and a lone one is plain text like any other', () => {
  assert.deepEqual(toks('&X : Type<0>'), [
    'all:X',
    'colon::',
    'sort:Type',
    'lt:<',
    'number:0',
    'gt:>',
  ]);
  assert.deepEqual(toks('a & b'), ['iden:a', 'text:&', 'iden:b']);
  assert.deepEqual(toks('\\&X'), ['text:&', 'iden:X']);
});

test('a sigil with no identifier after it is plain text', () => {
  assert.deepEqual(toks('# hash'), ['text:#', 'iden:hash']);
  assert.deepEqual(toks('@ at'), ['text:@', 'iden:at']);
  // Digits are numbers, not identifiers.
  assert.deepEqual(toks('cost: 4'), ['iden:cost', 'colon::', 'number:4']);
});

test('a sigil only takes the identifier it touches', () => {
  assert.deepEqual(toks('@ Sum'), ['text:@', 'iden:Sum']);
  assert.deepEqual(toks('@Sum more'), ['const:Sum', 'iden:more']);
});

test('a colon at the end of a line is punctuation, so prose needs no escape for it', () => {
  assert.deepEqual(toks('as follows:'), ['iden:as', 'iden:follows', 'colon::']);
});

test('an arrow is one token, and a lone dash is still text', () => {
  assert.deepEqual(toks('a->b'), ['iden:a', 'arrow:->', 'iden:b']);
  assert.deepEqual(toks('a-->b'), ['iden:a', 'text:-', 'arrow:->', 'iden:b']);
  assert.deepEqual(toks('a - b'), ['iden:a', 'text:-', 'iden:b']);
});

test('Prop, Type and Sort are sort keywords; levels follow an underscore and use , and +', () => {
  assert.deepEqual(toks('Nat : Type_0'), [
    'iden:Nat',
    'colon::',
    'sort:Type',
    'under:_',
    'number:0',
  ]);
  assert.deepEqual(toks('Prop'), ['sort:Prop']);
  assert.deepEqual(toks('Type'), ['sort:Type']);
  assert.deepEqual(toks('Sort'), ['sort:Sort']);
  assert.deepEqual(toks('Type_1'), ['sort:Type', 'under:_', 'number:1']);
  assert.deepEqual(toks('Sort_u+1'), [
    'sort:Sort',
    'under:_',
    'iden:u',
    'plus:+',
    'number:1',
  ]);
  assert.deepEqual(toks('max<a, b>'), [
    'iden:max',
    'lt:<',
    'iden:a',
    'comma:,',
    'iden:b',
    'gt:>',
  ]);
  assert.deepEqual(toks('**bold**'), ['text:**', 'iden:bold', 'text:**']);
});

test('identifiers cannot start with a digit; digits are numbers', () => {
  assert.deepEqual(toks('x1'), ['iden:x1']);
  assert.deepEqual(toks('1x'), ['number:1', 'iden:x']);
  // An `_` is its own token: it opens a list of levels, and a definition's `= _` has no body.
  assert.deepEqual(toks('_x'), ['under:_', 'iden:x']);
  assert.deepEqual(toks('_'), ['under:_']);
  // `rec` is an identifier like any other; the underscore after it opens levels.
  assert.deepEqual(toks('x.rec_u+1'), ['iden:x', 'text:.', 'iden:rec', 'under:_', 'iden:u', 'plus:+', 'number:1']);
  assert.deepEqual(toks('_recx'), ['under:_', 'iden:recx']);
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

test('no markdown carries meaning, so every bit of it is literal text', () => {
  assert.deepEqual(toks('**b**'), ['text:**', 'iden:b', 'text:**']);
  assert.deepEqual(toks('- a'), ['text:-', 'iden:a']);
  assert.deepEqual(toks('> q'), ['gt:>', 'iden:q']);
  assert.deepEqual(toks('1. x'), ['number:1', 'text:.', 'iden:x']);
});

test('a term needs brackets and an equals, so those three are tokens of their own', () => {
  assert.deepEqual(toks('(a)=b'), ['open:(', 'iden:a', 'close:)', 'eq:=', 'iden:b']);
});

test('braces and semicolons stay ordinary text', () => {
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

test('identifiers start with a letter and go on with letters and digits, an underscore ends one', () => {
  assert.deepEqual(toks('a1 2'), ['iden:a1', 'number:2']);
  assert.deepEqual(toks('a_1 2'), ['iden:a', 'under:_', 'number:1', 'number:2']);
  // After a sigil a name keeps its underscores, since prose has no levels.
  assert.deepEqual(toks('@a_1'), ['const:a_1']);
  assert.deepEqual(toks('a+b'), ['iden:a', 'plus:+', 'iden:b']);
});

test('numbers keep leading zeros in the raw spelling', () => {
  assert.deepEqual(toks('01'), ['number:01']);
  assert.deepEqual(toks('00'), ['number:00']);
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
