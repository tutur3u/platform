import { expect, it, vi } from 'vitest';
import SheetsEntry from './page';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  session: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock('next/server', () => ({ connection: mocks.connection }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next-intl/server', () => ({ getLocale: () => 'en' }));
vi.mock('@/i18n/routing', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/office-api', () => ({
  requireSheetsSession: mocks.session,
  officeApiOptions: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserDefaultWorkspace: mocks.workspace,
}));

it('enters request time before reading the Sheets session or workspace', async () => {
  const request = Promise.withResolvers<void>();
  mocks.connection.mockReturnValue(request.promise);
  mocks.session.mockResolvedValue({ id: 'session-user' });
  mocks.workspace.mockResolvedValue(null);

  const result = SheetsEntry();
  expect(mocks.connection).toHaveBeenCalledOnce();
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.workspace).not.toHaveBeenCalled();

  request.resolve();
  await expect(result).rejects.toThrow('NOT_FOUND');
  expect(mocks.session).toHaveBeenCalledOnce();
  expect(mocks.workspace).toHaveBeenCalledOnce();
});
