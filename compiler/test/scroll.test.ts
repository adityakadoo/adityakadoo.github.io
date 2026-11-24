import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block, Document, HeadingBlock, ListBlock, QuoteBlock } from '../scroll/ast';
import { E } from '../scroll/errors';
import { parseScroll } from '../scroll/parse';
import { renderHtml } from '../scroll/render';

/** The shape of a tree, as `kind(child, child)`, which is what every structural rule is about. */
function shape(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case 'line':
          return 'line';
        case 'quote':
          return `quote(${shape(b.children)})`;
        case 'heading':
          return `heading(${shape(b.children)})`;
        case 'list':
          return `list[${b.items.map((i) => (i.children.length ? `item(${shape(i.children)})` : 'item')).join(',')}]`;
      }
    })
    .join(',');
}

const tree = (source: string) => shape(parseScroll(source).blocks);
const html = (source: string) => renderHtml(parseScroll(source)).html;
const headings = (source: string) => renderHtml(parseScroll(source)).headings;

function fails(source: string, code: string) {
  assert.throws(() => parseScroll(source), (e: { code?: string }) => e.code === code, source);
}

const doc = (...lines: string[]) => lines.join('\n') + '\n';

// ---- what a run becomes -----------------------------------------------------------------

test('one line on its own is a paragraph', () => {
  assert.equal(tree('alone\n'), 'line');
  assert.equal(html('alone\n'), '<p>alone</p>');
});

test('one line owning a body is a heading, the body being its section', () => {
  assert.equal(tree(doc('title', '  body')), 'heading(line)');
});

test('two or more lines standing together are a list, one item each', () => {
  assert.equal(tree(doc('one', 'two')), 'list[item,item]');
  assert.equal(tree(doc('one', 'two', 'three')), 'list[item,item,item]');
});

test('a list item may own a body, which is the same production a heading uses', () => {
  assert.equal(tree(doc('one', '  under one', 'two')), 'list[item(line),item]');
  assert.equal(tree(doc('one', 'two', '  under two')), 'list[item,item(line)]');
});

test('a line with a body is a heading only when it stands alone, so a blank line makes one', () => {
  assert.equal(tree(doc('one', '  under one', 'two', '  under two')), 'list[item(line),item(line)]');
  assert.equal(tree(doc('one', '  under one', '', 'two', '  under two')), 'heading(line),heading(line)');
});

test('an indent with no line above it to own it is a quote', () => {
  assert.equal(tree('  quoted\n'), 'quote(line)');
  assert.equal(tree(doc('', '  quoted')), 'quote(line)');
});

test('a quote holds blocks like anywhere else, so it can hold a list or a heading', () => {
  assert.equal(tree(doc('  one', '  two')), 'quote(list[item,item])');
  assert.equal(tree(doc('  title', '    body')), 'quote(heading(line))');
});

test('a paragraph and the quote under it need a blank line, since otherwise it is a heading', () => {
  assert.equal(tree(doc('text', '  indented')), 'heading(line)');
  assert.equal(tree(doc('text', '', '  indented')), 'line,quote(line)');
});

// ---- blank lines ------------------------------------------------------------------------

test('a blank line ends a run, so two lines around one are two paragraphs', () => {
  assert.equal(tree(doc('one', '', 'two')), 'line,line');
  assert.equal(tree(doc('one', '', '', 'two')), 'line,line');
});

test('a body may span a blank line, as long as more of the body follows it', () => {
  assert.equal(tree(doc('title', '  first', '', '  second')), 'heading(line,line)');
});

test('a blank line between a body and the next line at the outer level ends the run', () => {
  assert.equal(tree(doc('title', '  body', '', 'after')), 'heading(line),line');
});

test('leading and trailing blank lines are not content', () => {
  assert.equal(tree('\n\nalone\n\n\n'), 'line');
  assert.equal(tree('\n\n'), '');
});

// ---- nesting ----------------------------------------------------------------------------

test('a heading inside a heading is simply indented one level further', () => {
  assert.equal(tree(doc('outer', '  inner', '    body')), 'heading(heading(line))');
});

test('nesting is unbounded and each level is one more indent', () => {
  assert.equal(tree(doc('a', '  b', '    c', '      d')), 'heading(heading(heading(line)))');
});

// ---- indentation errors -----------------------------------------------------------------

test('indentation is spaces, two per level, and nothing else parses', () => {
  fails('a\n\tb\n', E.TAB);
  fails('a\n   b\n', E.ODD_INDENT);
  fails('a\n b\n', E.ODD_INDENT);
});

test('a jump of more than one level has no line to be the body of', () => {
  fails('a\n    b\n', E.UNEXPECTED_INDENT);
  fails('    a\n', E.UNEXPECTED_INDENT);
});

test('coming back out may skip levels, because only going in needs a line to attach to', () => {
  assert.equal(tree(doc('a', '  b', '    c', 'd')), 'list[item(heading(line)),item]');
});

// ---- rendering --------------------------------------------------------------------------

test('a top-level heading is an h2 in a section, because the page title is the h1', () => {
  assert.equal(html(doc('Title', '  body')), '<section><h2 id="title">Title</h2>\n<p>body</p>\n</section>');
});

test('a nested heading goes one level deeper and is not wrapped again', () => {
  const out = html(doc('A', '  B', '    c'));
  assert.match(out, /<h2 id="a">A<\/h2>/);
  assert.match(out, /<h3 id="b">B<\/h3>/);
  assert.equal(out.match(/<section>/g)?.length, 1);
});

test('past h6 the tag clamps and aria-level keeps the real depth', () => {
  // Seven lines nest six headings: the innermost owns nothing, so it is a paragraph.
  const out = html(doc('a', '  b', '    c', '      d', '        e', '          f', '            g'));
  assert.match(out, /<h6 id="e">e<\/h6>/);
  assert.match(out, /<h6 id="f" role="heading" aria-level="7">f<\/h6>/);
  assert.match(out, /<p>g<\/p>/);
});

test('a heading reports its depth, text and slug for the table of contents', () => {
  assert.deepEqual(
    headings(doc('First one', '  x', '', 'Second', '  y', '    z')).map((h) => [h.depth, h.slug, h.text]),
    [
      [2, 'first-one', 'First one'],
      [2, 'second', 'Second'],
      [3, 'y', 'y'],
    ],
  );
});

test('two headings with the same text get distinct slugs', () => {
  assert.deepEqual(
    headings(doc('Same', '  x', '', 'Same', '  y')).map((h) => h.slug),
    ['same', 'same-1'],
  );
});

test('a list is a ul, and an item with a body holds that body inside its li', () => {
  assert.equal(html(doc('one', 'two')), '<ul>\n<li>one</li>\n<li>two</li>\n</ul>');
  assert.match(html(doc('one', '  under', 'two')), /<li>one\n<p>under<\/p>\n<\/li>/);
});

test('a quote is a blockquote', () => {
  assert.equal(html('  q\n'), '<blockquote>\n<p>q</p>\n</blockquote>');
});

// ---- words --------------------------------------------------------------------------

test('each sigil has its own rendering', () => {
  const out = html('@c #u &X\n');
  // Three views per sigil; raw keeps the mark, `&` is a highlight rather than `<code>`.
  assert.match(out, /prose-sigil/);
  assert.match(out, /term-view-raw"><strong>@c<\/strong>/);
  assert.match(out, /term-view-code"><strong>c<\/strong>/);
  assert.match(out, /term-view-raw"><u>#u<\/u>/);
  assert.match(out, /prose-focus">&amp;X<\/span>/);
  assert.match(out, /prose-focus">X<\/span>/);
});

test('a backslash name in prose is set as maths, by what the name looks like', () => {
  const text = (src: string) => html(src).replace(/<[^>]*>/g, '');
  assert.match(text('\\alpha\n'), /α/);
  assert.match(text('\\n\n'), /n/);
  assert.match(html('\\alpha\n'), /class="katex"/);
});

test('a name KaTeX has no command for is set as text, silently', () => {
  assert.match(html('\\notacommand\n').replace(/<[^>]*>/g, ''), /notacommand/);
});

test('text is escaped, never interpreted, so markdown and HTML are both literal', () => {
  assert.equal(html('**b** <i>x</i> & >\n'), '<p>**b** &lt;i&gt;x&lt;/i&gt; &amp; &gt;</p>');
});

test('spacing inside a line is reproduced as written', () => {
  assert.equal(html('a   b\n'), '<p>a   b</p>');
});

test('an escaped sigil renders as the character, so a note can talk about its own syntax', () => {
  assert.equal(html('\\@name and \\\\x\n'), '<p>@name and \\x</p>');
});

// ---- a whole document -------------------------------------------------------------------

test('a document of every block kind', () => {
  const source = doc(
    'Intro',
    '  A paragraph.',
    '',
    '    quoted',
    '',
    '  first',
    '  second',
    '    nested',
    '',
    '  Sub',
    '    deeper',
  );
  const parsed: Document = parseScroll(source);
  assert.equal(shape(parsed.blocks), 'heading(line,quote(line),list[item,item(line)],heading(line))');
  assert.deepEqual(
    headings(source).map((h) => h.depth),
    [2, 3],
  );
});
