import { describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: { id: 'd1', name: 'Plan' }, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  notFound: () => {
    throw new Error('not found');
  },
}));

describe('public document metadata', () => {
  it('keeps shared documents out of search indexes', async () => {
    const { generateMetadata } = await import('./layout');
    const metadata = await generateMetadata({
      params: Promise.resolve({ locale: 'en', documentId: 'd1' }),
    });

    expect(metadata.title).toBe('Plan - Document');
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
  });
});
