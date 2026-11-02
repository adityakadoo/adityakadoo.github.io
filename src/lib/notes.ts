import type { CollectionEntry } from 'astro:content';

export const NOTE_SECTIONS = [
  {
    collection: 'courses' as const,
    path: '/courses/',
    label: 'Undergrad Courses',
    description: 'Notes from undergraduate courses I have taken.',
  },
  {
    collection: 'programming' as const,
    path: '/programming/',
    label: 'Programming',
    description: 'Notes on programming languages and software.',
  },
] as const;

export type NoteCollection = (typeof NOTE_SECTIONS)[number]['collection'];
export type NoteEntry = CollectionEntry<NoteCollection>;

export function formatDate(date: Date): string {
  return date.toLocaleDateString('en-CA');
}

export function titleFromSlug(slug: string): string {
  return slug
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isSectionIndex(entry: { id: string }): boolean {
  return entry.id === '_index';
}

export function publishedNotes<C extends NoteCollection>(
  entries: CollectionEntry<C>[],
  opts: { drafts?: boolean } = {},
): CollectionEntry<C>[] {
  const includeDrafts = opts.drafts ?? false;
  return entries
    .filter((entry) => !isSectionIndex(entry) && (includeDrafts || !entry.data.draft))
    .sort((a, b) => a.data.date.getTime() - b.data.date.getTime());
}

export function neighbors<C extends NoteCollection>(
  entries: CollectionEntry<C>[],
  currentId: string,
  opts: { drafts?: boolean } = {},
) {
  const notes = publishedNotes(entries, opts);
  const index = notes.findIndex((entry) => entry.id === currentId);
  if (index === -1) return { prev: undefined, next: undefined };
  return {
    prev: index > 0 ? notes[index - 1] : undefined,
    next: index < notes.length - 1 ? notes[index + 1] : undefined,
  };
}

export function withTrailingSlash(path: string): string {
  if (!path || path === '/') return '/';
  return path.endsWith('/') ? path : `${path}/`;
}

export type NearbyLink = {
  label: string;
  href: string;
  current: boolean;
};

export type NearbySection = {
  label: string;
  href: string;
  notes: NearbyLink[];
};

/** Folder-style nav: ancestors plus siblings, or children when the page is a folder. */
export function nearbyNav(
  pathname: string,
  sections: NearbySection[],
  homeLabel: string,
): { ancestors: NearbyLink[]; peers: NearbyLink[]; peerLabel: string } {
  const path = withTrailingSlash(pathname);
  const home: NearbyLink = { label: homeLabel, href: '/', current: path === '/' };
  const sectionLinks = sections.map((section) => ({
    label: section.label,
    href: section.href,
    current: path === section.href || path.startsWith(section.href),
  }));

  if (path === '/') {
    return { ancestors: [], peers: sectionLinks, peerLabel: 'Here' };
  }

  for (const section of sections) {
    if (path === section.href) {
      return { ancestors: [home], peers: section.notes, peerLabel: 'In this folder' };
    }
    if (path.startsWith(section.href)) {
      return {
        ancestors: [home, { label: section.label, href: section.href, current: false }],
        peers: section.notes,
        peerLabel: 'Nearby',
      };
    }
  }

  return { ancestors: [home], peers: [], peerLabel: 'Here' };
}

export function breadcrumbs(pathname: string): { label: string; href: string }[] {
  const segments = pathname.split('/').filter(Boolean);
  const crumbs: { label: string; href: string }[] = [];
  let href = '';

  for (const segment of segments) {
    href = withTrailingSlash(`${href}/${segment}`);
    crumbs.push({
      label: titleFromSlug(segment),
      href,
    });
  }

  return crumbs;
}
