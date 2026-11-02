---
import { getCollection, getEntry, render } from 'astro:content';
import { site } from '../site';
import { NOTE_SECTIONS, publishedNotes } from './notes';
import { markdownToPlainText } from './plain-text';
import type { SearchDoc } from './search';

export async function buildSearchIndex(): Promise<SearchDoc[]> {
  const docs: SearchDoc[] = [
    {
      title: site.title,
      url: '/',
      description: site.description,
      headings: NOTE_SECTIONS.map((section) => section.label),
      body: site.description,
    },
  ];

  for (const section of NOTE_SECTIONS) {
    const all = await getCollection(section.collection);
    const notes = publishedNotes(all);
    const index = await getEntry(section.collection, '_index');
    if (index) {
      const { headings } = await render(index);
      docs.push({
        title: index.data.title,
        url: section.path,
        description: index.data.description ?? '',
        headings: headings.map((heading) => heading.text),
        body: markdownToPlainText(index.body),
      });
    }
    for (const entry of notes) {
      const { headings } = await render(entry);
      docs.push({
        title: entry.data.title,
        url: `${section.path}${entry.id}/`,
        description: entry.data.description ?? '',
        headings: headings.map((heading) => heading.text),
        body: markdownToPlainText(entry.body),
      });
    }
  }

  return docs;
}
