import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'vi' }));
vi.mock('@/i18n/navigation', () => ({ redirect: mocks.redirect }));

import WorkspaceRootPage from './page';

beforeEach(() => mocks.redirect.mockClear());

describe('pay workspace root', () => {
  it('sends /<ws> to that workspace billing page in the active locale', async () => {
    await WorkspaceRootPage({ params: Promise.resolve({ wsId: 'personal' }) });
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith({
      href: '/personal/billing',
      locale: 'vi',
    });
  });

  it('keeps the workspace id inside one path segment', async () => {
    await WorkspaceRootPage({
      params: Promise.resolve({ wsId: '../dashboard' }),
    });
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith({
      href: '/..%2Fdashboard/billing',
      locale: 'vi',
    });
  });
});
