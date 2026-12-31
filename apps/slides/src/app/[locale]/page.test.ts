import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SlidesEntry from './page';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  getContext: vi.fn(),
  getLocale: vi.fn(),
  listWorkspaces: vi.fn(),
  officeApiOptions: vi.fn(),
  redirect: vi.fn(),
  session: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: mocks.connection,
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => mocks.getLocale(),
}));
vi.mock('@/i18n/routing', () => ({
  defaultLocale: 'en',
  supportedLocales: ['en', 'vi'],
  redirect: (...args: unknown[]) => {
    mocks.redirect(...args);
    throw new Error('REDIRECT');
  },
}));
vi.mock('@/lib/office-api', () => ({
  requireSlidesSession: mocks.session,
  officeApiOptions: mocks.officeApiOptions,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserDefaultWorkspace: mocks.workspace,
  listWorkspaces: mocks.listWorkspaces,
}));
vi.mock('@tuturuuu/internal-api/office', () => ({
  workspaceOffice: (wsId: string) => ({
    getContext: (kind: string) => mocks.getContext(wsId, kind),
  }),
}));

const personal = { id: 'personal-id', name: 'Ada', personal: true };
const team = { id: 'team-id', name: 'Product Team', personal: false };
const zeta = { id: 'zeta-id', name: 'Zeta', personal: false };
const archive = { id: 'archive-id', name: 'Archive', personal: false };

function enableOnly(ids: string[]) {
  mocks.getContext.mockImplementation(async (wsId: string, kind: string) => {
    expect(kind).toBe('slides');
    if (ids.includes(wsId)) return { ws_id: wsId, kind, can_create: true };
    throw new Error('NOT_ENABLED');
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.connection.mockResolvedValue(undefined);
  mocks.session.mockResolvedValue({ id: 'session-user' });
  mocks.officeApiOptions.mockResolvedValue({});
  mocks.getLocale.mockResolvedValue('en');
  mocks.workspace.mockResolvedValue(personal);
  mocks.listWorkspaces.mockResolvedValue([personal, team]);
});

describe('SlidesEntry', () => {
  it('enters request time before reading the Slides session or workspace', async () => {
    const request = Promise.withResolvers<void>();
    mocks.connection.mockReturnValue(request.promise);
    mocks.workspace.mockResolvedValue(null);
    mocks.listWorkspaces.mockResolvedValue([]);
    enableOnly([]);

    const result = SlidesEntry();
    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.workspace).not.toHaveBeenCalled();

    request.resolve();
    await expect(result).rejects.toThrow('REDIRECT');
    expect(mocks.session).toHaveBeenCalledOnce();
    expect(mocks.workspace).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/personal',
      locale: 'en',
    });
  });

  it('redirects to the default workspace when Slides is enabled there', async () => {
    enableOnly([personal.id, team.id]);
    await expect(SlidesEntry()).rejects.toThrow('REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/personal',
      locale: 'en',
    });
    expect(mocks.getContext).toHaveBeenCalledTimes(1);
    expect(mocks.getContext).toHaveBeenCalledWith(personal.id, 'slides');
  });

  it('uses the internal slug for the root workspace when enabled', async () => {
    mocks.workspace.mockResolvedValue({
      id: ROOT_WORKSPACE_ID,
      name: 'Tuturuuu',
      personal: false,
    });
    enableOnly([ROOT_WORKSPACE_ID]);
    await expect(SlidesEntry()).rejects.toThrow('REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/internal',
      locale: 'en',
    });
  });

  it('falls back to the first enabled workspace sorted personal-first, then name, then id', async () => {
    mocks.getLocale.mockResolvedValue('vi');
    mocks.workspace.mockResolvedValue(archive);
    mocks.listWorkspaces.mockResolvedValue([zeta, archive, team]);
    enableOnly([zeta.id, team.id]);

    await expect(SlidesEntry()).rejects.toThrow('REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/team-id',
      locale: 'vi',
    });
  });

  it('prefers personal over named teams when default is disabled and personal is enabled', async () => {
    mocks.workspace.mockResolvedValue(archive);
    mocks.listWorkspaces.mockResolvedValue([zeta, team, personal, archive]);
    enableOnly([zeta.id, team.id, personal.id]);

    await expect(SlidesEntry()).rejects.toThrow('REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/personal',
      locale: 'en',
    });
  });

  it('short-circuits candidate workspace checks in bounded batches', async () => {
    const many = Array.from({ length: 10 }, (_, index) => ({
      id: `ws-${String(index).padStart(2, '0')}`,
      name: `Workspace ${String(index).padStart(2, '0')}`,
      personal: false,
    }));
    mocks.workspace.mockResolvedValue(archive);
    mocks.listWorkspaces.mockResolvedValue([archive, ...many]);
    enableOnly(['ws-01', 'ws-09']);

    await expect(SlidesEntry()).rejects.toThrow('REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/ws-01',
      locale: 'en',
    });
    // Default workspace (1) + first batch of 4 candidates = 5 checks (stops before batch 2).
    expect(mocks.getContext).toHaveBeenCalledTimes(5);
  });

  it('falls back to personal when no workspace has Slides enabled or lookups fail', async () => {
    mocks.workspace.mockRejectedValue(new Error('network'));
    mocks.listWorkspaces.mockRejectedValue(new Error('network'));
    enableOnly([]);

    await expect(SlidesEntry()).rejects.toThrow('REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/personal',
      locale: 'en',
    });
  });
});
