import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WhiteboardsAppEntryPage from '@/app/[locale]/(dashboard)/whiteboards/page';

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getUserDefaultWorkspace: vi.fn(),
}));

vi.mock('@tuturuuu/utils/user-helper', () => mocks);
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: (target: string) => {
    throw new Error(target);
  },
}));

function enter(locale: string) {
  return WhiteboardsAppEntryPage({ params: Promise.resolve({ locale }) });
}

describe('Whiteboards Web entry', () => {
  beforeEach(() => {
    mocks.getCurrentUser.mockReset();
    mocks.getUserDefaultWorkspace.mockReset();
  });

  it.each([
    ['en', '/login?nextUrl=%2Fwhiteboards'],
    ['vi', '/login?nextUrl=%2Fvi%2Fwhiteboards'],
  ])('returns signed-out visitors to the %s entry', async (locale, target) => {
    mocks.getCurrentUser.mockResolvedValue(null);
    await expect(enter(locale)).rejects.toEqual(new Error(target));
    expect(mocks.getUserDefaultWorkspace).not.toHaveBeenCalled();
  });

  it.each([
    { workspace: null, slug: 'personal' },
    { workspace: { id: 'ws-1', personal: true }, slug: 'personal' },
    { workspace: { id: ROOT_WORKSPACE_ID }, slug: 'internal' },
    { workspace: { id: 'ws-2' }, slug: 'ws-2' },
  ])('opens the default workspace at $slug', async ({ workspace, slug }) => {
    mocks.getCurrentUser.mockResolvedValue({ id: 'user' });
    mocks.getUserDefaultWorkspace.mockResolvedValue(workspace);
    await expect(enter('en')).rejects.toEqual(
      new Error(`/${slug}/whiteboards`)
    );
    await expect(enter('vi')).rejects.toEqual(
      new Error(`/vi/${slug}/whiteboards`)
    );
  });
});
