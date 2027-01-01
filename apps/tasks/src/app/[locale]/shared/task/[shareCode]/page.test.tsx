import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => {
  const query = {
    eq: () => query,
    select: () => query,
    single: async () => ({ data: null }),
  };
  return { createClient: async () => ({ from: () => query }) };
});
vi.mock('next/headers', () => ({ cookies: async () => '' }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/constants/common', () => ({ API_URL: 'https://api.invalid' }));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: async () => ({ user: { id: 'person' } }),
}));
vi.mock('./content', () => ({ default: () => <p>task</p> }));

import SharedTaskPage from './page';

const render = async (status: number) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status }))
  );
  return renderToStaticMarkup(
    await SharedTaskPage({ params: Promise.resolve({ shareCode: 'code' }) })
  );
};

describe('shared task page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('tells someone without access to ask for it', async () => {
    const html = await render(403);
    expect(html).toContain('no_access_hint');
    expect(html).not.toContain('Share link not found');
  });

  it('keeps the other answers', async () => {
    expect(await render(404)).toContain('Share link not found');
    expect(await render(200)).toContain('task');
  });
});
