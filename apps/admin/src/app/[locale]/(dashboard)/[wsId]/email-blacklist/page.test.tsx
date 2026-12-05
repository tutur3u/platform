import { expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  data: vi.fn(),
  permissions: vi.fn(),
  session: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mock.session,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({ createClient: mock.data }));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mock.permissions,
}));
vi.mock('next/navigation', () => ({
  notFound() {
    throw new Error('Not Found');
  },
}));
vi.mock('next-intl/server', () => ({ getTranslations: vi.fn() }));
vi.mock('@tuturuuu/ui/custom/feature-summary', () => ({ default: () => null }));
vi.mock('@tuturuuu/ui/separator', () => ({ Separator: () => null }));
vi.mock('@/components/custom-data-table', () => ({
  CustomDataTable: () => null,
}));
vi.mock('@/components/workspace-wrapper', () => ({ default: () => null }));
vi.mock('./added-by-names', () => ({ withAddedByNames: vi.fn() }));
vi.mock('./columns', () => ({ getEmailBlacklistColumns: vi.fn() }));
vi.mock('./filters', () => ({ default: () => null }));
vi.mock('./form', () => ({ default: () => null }));
// The legacy page's dependency is mocked so the negative control reaches its entry point.
vi.mock('@tuturuuu/utils/user-helper', () => ({ getCurrentUser: vi.fn() }));

import EmailBlacklistPage from './page';

it('refuses a missing Admin session before workspace permissions or data', async () => {
  mock.session.mockResolvedValue(null);
  await expect(
    EmailBlacklistPage({
      params: Promise.resolve({ locale: 'en', wsId: 'internal' }),
      searchParams: Promise.resolve({}),
    })
  ).rejects.toThrow('Not Found');
  expect(mock.session).toHaveBeenCalledExactlyOnceWith('admin');
  expect(mock.permissions).not.toHaveBeenCalled();
  expect(mock.data).not.toHaveBeenCalled();
});
