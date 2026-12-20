type WebFallback = {
  route: string;
  app: 'docs-app' | 'slides' | 'sheets';
  removeAfter: `${number}-${number}-${number}`;
};

export const webFallbacks = [
  { route: 'documents/page.tsx', app: 'docs-app', removeAfter: '2027-01-31' },
  { route: 'documents/layout.tsx', app: 'docs-app', removeAfter: '2027-01-31' },
  {
    route: 'documents/[documentId]/page.tsx',
    app: 'docs-app',
    removeAfter: '2027-01-31',
  },
  {
    route: 'documents/[documentId]/layout.tsx',
    app: 'docs-app',
    removeAfter: '2027-01-31',
  },
  { route: 'office/slides/page.tsx', app: 'slides', removeAfter: '2027-01-31' },
  {
    route: 'office/slides/new/page.tsx',
    app: 'slides',
    removeAfter: '2027-01-31',
  },
  {
    route: 'office/slides/[itemId]/page.tsx',
    app: 'slides',
    removeAfter: '2027-01-31',
  },
  {
    route: 'office/slides/[itemId]/present/page.tsx',
    app: 'slides',
    removeAfter: '2027-01-31',
  },
  { route: 'office/sheets/page.tsx', app: 'sheets', removeAfter: '2027-01-31' },
  {
    route: 'office/sheets/new/page.tsx',
    app: 'sheets',
    removeAfter: '2027-01-31',
  },
  {
    route: 'office/sheets/[itemId]/page.tsx',
    app: 'sheets',
    removeAfter: '2027-01-31',
  },
] as const satisfies readonly WebFallback[];
