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
  it.each([
    ['en', 'Plan - Document'],
    ['vi', 'Plan - Tài liệu'],
  ])(
    'keeps shared documents out of search indexes (%s)',
    async (locale, title) => {
      const { generateMetadata } = await import('./layout');
      const metadata = await generateMetadata({
        params: Promise.resolve({ locale, documentId: 'd1' }),
      });

      expect(metadata.title).toBe(title);
      expect(metadata.robots).toMatchObject({
        index: false,
        follow: false,
        googleBot: { index: false, follow: false },
      });
    }
  );
});
