import { defineCollection, z } from 'astro:content';
import { scrollsLoader } from './loaders/scrolls';

const noteSchema = z.object({
  title: z.string(),
  date: z.coerce.date(),
  draft: z.boolean().default(false),
  math: z.boolean().default(false),
  tags: z.array(z.string()).optional(),
  description: z.string().optional(),
  toc: z.boolean().default(false),
  footer: z.boolean().default(true),
  emoji: z.string().optional(),
  clip: z.boolean().default(false),
  // Which compiler builds this note: 'scroll' (new language) or 'legacy' (Markdown).
  // Omitted: decided by file extension (.scroll -> scroll, .md -> legacy).
  compiler: z.string().optional(),
});

// Each collection is a folder under src/content, compiled by ../compiler via the loader.
const courses = defineCollection({
  loader: scrollsLoader({ contentRoot: 'src/content' }),
  schema: noteSchema,
});

const programming = defineCollection({
  loader: scrollsLoader({ contentRoot: 'src/content' }),
  schema: noteSchema,
});

export const collections = { courses, programming };
