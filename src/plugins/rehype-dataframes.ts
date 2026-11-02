type HastEl = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastEl[];
};

function classList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return value.split(/\s+/).filter(Boolean);
  return [];
}

function inDataframe(ancestors: HastEl[]): boolean {
  return ancestors.some((node) => {
    const cls = classList(node.properties?.className);
    return cls.includes('dataframe-view') || cls.includes('json-view') || cls.includes('dataframe-scroll');
  });
}

function wrapTable(table: HastEl, parent: HastEl): void {
  const children = parent.children ?? [];
  const index = children.indexOf(table);
  if (index < 0) return;
  children[index] = {
    type: 'element',
    tagName: 'div',
    properties: { className: ['dataframe-view'], dataSource: 'markdown' },
    children: [
      {
        type: 'element',
        tagName: 'div',
        properties: { className: ['dataframe-scroll', 'dataframe-snapshot'] },
        children: [table],
      },
    ],
  };
}

/** Wrap GFM `<table>` nodes in a dataframe shell so the client viewer can hydrate them. */
export function rehypeDataframes() {
  return (tree: { type: string; children?: HastEl[] }) => {
    const walk = (node: HastEl, ancestors: HastEl[]) => {
      if (node.type === 'element' && node.tagName === 'table' && !inDataframe(ancestors)) {
        const parent = ancestors[ancestors.length - 1];
        if (parent) wrapTable(node, parent);
        return;
      }
      for (const child of node.children ?? []) walk(child, [...ancestors, node]);
    };
    walk(tree as HastEl, []);
  };
}
