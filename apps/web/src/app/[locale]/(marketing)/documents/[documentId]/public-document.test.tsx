import { beforeEach, describe, expect, it, vi } from 'vitest';
import { publicDocumentContent } from './public-document';

const select = vi.fn();
const row = {
  id: 'd1',
  name: 'Plan',
  content: { type: 'doc', content: [] },
};

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: (columns: string) => {
        select(columns);
        const query = {
          eq: () => query,
          single: async () => ({ data: row, error: null }),
        };
        return query;
      },
    }),
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('./document-content', () => ({ default: () => null }));
vi.mock('next-intl/server', () => ({
  getMessages: async () => ({
    common: {
      public_document: 'Public document',
      checklist: { completed: 'Completed' },
      unrelated: 'Not shipped',
    },
    dashboard: { title: 'Not shipped' },
  }),
}));

beforeEach(() => select.mockClear());

describe('public document page', () => {
  it('reads only the id, name and content of the document', async () => {
    const { default: PublicDocumentPage } = await import('./page');
    const element = await PublicDocumentPage({
      params: Promise.resolve({ locale: 'en', documentId: 'd1' }),
    });

    expect(select).toHaveBeenCalledWith('id, name, content');
    expect(element.props.children.props.document).toEqual(row);
  });

  it('ships the badge and task list labels the read-only editor uses', async () => {
    const { default: PublicDocumentPage } = await import('./page');
    const element = await PublicDocumentPage({
      params: Promise.resolve({ locale: 'en', documentId: 'd1' }),
    });

    expect(element.props.locale).toBe('en');
    expect(element.props.messages).toEqual({
      common: {
        public_document: 'Public document',
        checklist: { completed: 'Completed' },
      },
    });
  });
});

describe('public document metadata', () => {
  it('leaves the title to the layout, which names the document', async () => {
    const page = await import('./page');
    expect(page).not.toHaveProperty('metadata');
    expect(page).not.toHaveProperty('generateMetadata');

    const { generateMetadata } = await import('./layout');
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: 'en', documentId: 'd1' }),
    });
    expect(JSON.stringify(metadata.title)).toContain('Plan');
  });
});

describe('publicDocumentContent', () => {
  it('keeps stored editor JSON', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph' }] };
    expect(publicDocumentContent(doc)).toBe(doc);
    expect(publicDocumentContent(JSON.stringify(doc))).toEqual(doc);
  });

  it('wraps plain text from older documents in a paragraph', () => {
    expect(publicDocumentContent('Hello')).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
      ],
    });
  });

  it('has no content for an empty document', () => {
    expect(publicDocumentContent(null)).toBe(null);
    expect(publicDocumentContent('')).toBe(null);
  });
});
