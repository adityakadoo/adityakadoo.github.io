/**
 * LEGACY pass-through: renders notes with the existing unified (remark/rehype) pipeline.
 *
 * This is the only place in `compiler/` allowed to reach into `src/`, and only to reuse
 * the old plugins unchanged. It exists so v0 produces byte-identical output to the old
 * Astro setup. It is deleted when the real parser and HTML backend replace it.
 *
 * It previously lived in `astro.config.mjs`. It moved here because anything imported by
 * the Astro config restarts the dev server on change, which would defeat hot reload.
 */
import {
  createMarkdownProcessor,
  markdownConfigDefaults,
  parseFrontmatter,
  type MarkdownProcessor,
} from '@astrojs/markdown-remark';
import remarkDirective from 'remark-directive';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { scrollsSyntaxTheme } from '../syntax-theme';
import { rehypeDataframes } from '../../src/plugins/rehype-dataframes';
import { rehypeIrIds } from '../../src/plugins/rehype-ir-ids';
import { rehypeNestDisplayMath } from '../../src/plugins/rehype-nest-display-math';
import { rehypeSections } from '../../src/plugins/rehype-sections';
import { remarkAttachTightBlocks } from '../../src/plugins/remark-attach-tight-blocks';
import { remarkContentBlocks } from '../../src/plugins/remark-content-blocks';
import { remarkDeflistSafe } from '../../src/plugins/remark-deflist-safe';
import { remarkIrIds } from '../../src/plugins/remark-ir-ids';
import { remarkRepairMathFences } from '../../src/plugins/remark-repair-math-fences';
import { remarkUnderline } from '../../src/plugins/remark-underline';
import type { Heading } from '../types';

let processorPromise: Promise<MarkdownProcessor> | undefined;

function processor(): Promise<MarkdownProcessor> {
  processorPromise ??= createMarkdownProcessor({
    ...markdownConfigDefaults,
    remarkPlugins: [
      remarkGfm,
      remarkMath,
      remarkRepairMathFences,
      remarkDeflistSafe,
      remarkAttachTightBlocks,
      remarkDirective,
      remarkUnderline,
      remarkContentBlocks,
      remarkIrIds,
    ],
    rehypePlugins: [
      rehypeSections,
      [rehypeKatex, { throwOnError: false, strict: false }],
      rehypeNestDisplayMath,
      rehypeIrIds,
      rehypeDataframes,
    ],
    shikiConfig: { ...markdownConfigDefaults.shikiConfig, theme: scrollsSyntaxTheme as never },
  });
  return processorPromise;
}

export interface LegacyRender {
  meta: Record<string, unknown>;
  body: string;
  html: string;
  headings: Heading[];
}

export async function renderLegacyMarkdown(raw: string): Promise<LegacyRender> {
  const { frontmatter, content } = parseFrontmatter(raw, { frontmatter: 'remove' });
  const body = content.trim();
  const md = await processor();
  const result = await md.render(body, { frontmatter });
  return {
    meta: frontmatter,
    body,
    html: result.code,
    headings: result.metadata.headings.map(({ depth, text, slug }) => ({ depth, text, slug })),
  };
}
