import { InternalApiError } from '@tuturuuu/internal-api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadWikiSpace,
  loadWikiWorkspace,
} from '../app/[locale]/(dashboard)/[wsId]/_lib/context';

const mock = vi.hoisted(() => ({
  session: vi.fn(),
  forwarded: vi.fn(),
  context: vi.fn(),
  space: vi.fn(),
  wiki: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mock.session,
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: mock.forwarded,
}));
vi.mock('@tuturuuu/internal-api/wiki', () => ({ workspaceWiki: mock.wiki }));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  mock.session.mockResolvedValue({ id: 'session-user' });
  mock.wiki.mockReturnValue({
    getWorkspaceContext: mock.context,
    getSpace: mock.space,
  });
  mock.context.mockResolvedValue({ ws_id: 'resolved-id', can_create: false });
});

describe('Wiki workspace admission', () => {
  it('refuses an absent app session before any workspace read', async () => {
    mock.session.mockResolvedValue(null);
    await expect(loadWikiWorkspace('personal')).rejects.toThrow('NOT_FOUND');
    expect(mock.session).toHaveBeenCalledWith('wiki');
    expect(mock.wiki).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])(
    'hides workspace and space access after Web returns %d',
    async (status) => {
      mock.context.mockRejectedValue(
        new InternalApiError('Wiki access denied', status)
      );
      await expect(loadWikiSpace('acme', 'restricted')).rejects.toThrow(
        'NOT_FOUND'
      );
      expect(mock.space).not.toHaveBeenCalled();
    }
  );

  it('uses the resolved workspace ID, forwarding only request auth to Web', async () => {
    const options = { baseUrl: 'https://tuturuuu.com' };
    mock.forwarded.mockReturnValue(options);
    mock.space.mockResolvedValue({
      pages: [],
      space: { access: { canRead: true, canEdit: false, canManage: false } },
    });
    await expect(loadWikiSpace('acme', 'handbook')).resolves.toMatchObject({
      wsId: 'resolved-id',
      access: { canRead: true, canEdit: false, canManage: false },
    });
    expect(mock.wiki.mock.calls).toEqual([
      ['acme', options],
      ['resolved-id', options],
    ]);
    expect(mock.space).toHaveBeenCalledWith('handbook');
  });
});
