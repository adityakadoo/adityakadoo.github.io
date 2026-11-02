export interface SearchDoc {
  title: string;
  url: string;
  description: string;
  headings: string[];
  body: string;
}

export interface SearchHit extends SearchDoc {
  score: number;
  snippet: string;
}

function tokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function countMatches(haystack: string, terms: string[]): number {
  const lower = haystack.toLowerCase();
  return terms.reduce((sum, term) => sum + (lower.includes(term) ? 1 : 0), 0);
}

function snippetFrom(text: string, terms: string[], fallback: string): string {
  const lower = text.toLowerCase();
  const index = terms.reduce((found, term) => {
    if (found >= 0) return found;
    return lower.indexOf(term);
  }, -1);
  if (index < 0) {
    const clip = fallback.trim() || text.trim();
    return clip.length > 160 ? `${clip.slice(0, 157)}…` : clip;
  }
  const start = Math.max(0, index - 48);
  const chunk = text.slice(start, start + 160).trim();
  const prefix = start > 0 ? '…' : '';
  const suffix = start + 160 < text.length ? '…' : '';
  return `${prefix}${chunk}${suffix}`;
}

export function searchDocs(docs: SearchDoc[], query: string, limit = 12): SearchHit[] {
  const terms = tokens(query);
  if (!terms.length) return [];

  return docs
    .map((doc) => {
      const titleHits = countMatches(doc.title, terms);
      const headingHits = countMatches(doc.headings.join(' '), terms);
      const descriptionHits = countMatches(doc.description, terms);
      const bodyHits = countMatches(doc.body, terms);
      const score = titleHits * 8 + headingHits * 4 + descriptionHits * 3 + bodyHits;
      const snippet = snippetFrom(
        [doc.description, doc.headings.join('. '), doc.body].filter(Boolean).join(' '),
        terms,
        doc.description,
      );
      return { ...doc, score, snippet };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, limit);
}
