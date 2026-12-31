import { InternalApiError } from '@tuturuuu/internal-api/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  listSlides,
  loadSlidesItem,
  loadSlidesWorkspace,
} from '../app/[locale]/(dashboard)/[wsId]/_lib/context';

const ITEM = '00000000-0000-4000-8000-000000000001';

const mock = vi.hoisted(() => ({
  session: vi.fn(),
  forwarded: vi.fn(),
  context: vi.fn(),
  list: vi.fn(),
  item: vi.fn(),
  office: vi.fn(),
}));

vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mock.session,
}));
vi.mock('@tuturuuu/internal-api/client', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/client')>()),
  withForwardedInternalApiAuth: mock.forwarded,
}));
vi.mock('@tuturuuu/internal-api/office', () => ({
  workspaceOffice: mock.office,
}));
vi.mock('@tuturuuu/start-bridge/next/headers', () => ({
  headers: async () => new Headers(),
}));
vi.mock('@tuturuuu/start-bridge/next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));

const access = { canRead: true, canEdit: true, canManage: false };

beforeEach(() => {
  vi.resetAllMocks();
  mock.session.mockResolvedValue({ id: 'session-user' });
  mock.office.mockReturnValue({
    getContext: mock.context,
    listItems: mock.list,
    getItem: mock.item,
  });
  mock.context.mockResolvedValue({
    ws_id: 'resolved-id',
    kind: 'slides',
    can_create: true,
  });
});

describe('Slides workspace admission', () => {
  it('refuses an absent app session before any workspace read', async () => {
    mock.session.mockResolvedValue(null);
    await expect(loadSlidesWorkspace('personal')).rejects.toThrow('NOT_FOUND');
    expect(mock.session).toHaveBeenCalledWith('slides');
    expect(mock.office).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])(
    'renders 404 for a non-member or disabled flag after Web returns %d',
    async (status) => {
      mock.context.mockRejectedValue(
        new InternalApiError('Office access denied', status)
      );
      await expect(loadSlidesItem('acme', ITEM)).rejects.toThrow('NOT_FOUND');
      expect(mock.item).not.toHaveBeenCalled();
    }
  );

  it('keeps unexpected Web failures visible as errors', async () => {
    mock.context.mockRejectedValue(new InternalApiError('Down', 503));
    await expect(loadSlidesWorkspace('acme')).rejects.toThrow('Down');
  });

  it('asks Web for the slides kind with only forwarded request auth', async () => {
    const options = { baseUrl: 'https://tuturuuu.com' };
    mock.forwarded.mockReturnValue(options);
    mock.list.mockResolvedValue({
      items: [
        { id: 'a', kind: 'slides' },
        { id: 'b', kind: 'sheet' },
      ],
      next_cursor: null,
    });
    await expect(listSlides('acme', 'not-a-cursor')).resolves.toMatchObject({
      wsId: 'resolved-id',
      canCreate: true,
      items: [{ id: 'a' }],
    });
    expect(mock.context).toHaveBeenCalledWith('slides');
    expect(mock.list).toHaveBeenCalledWith({ kind: 'slides' });
    // The first page is requested by the addressed slug alongside admission.
    expect(mock.office.mock.calls).toEqual([
      ['acme', options],
      ['acme', options],
    ]);
  });

  it('renders 404 for malformed ids, other kinds and unreadable items', async () => {
    await expect(loadSlidesItem('acme', 'new-ish')).rejects.toThrow(
      'NOT_FOUND'
    );
    expect(mock.session).not.toHaveBeenCalled();
    mock.item.mockResolvedValueOnce({ item: { kind: 'sheet' }, access });
    await expect(loadSlidesItem('acme', ITEM)).rejects.toThrow('NOT_FOUND');
    mock.item.mockResolvedValueOnce({
      item: { kind: 'slides' },
      access: { ...access, canRead: false },
    });
    await expect(loadSlidesItem('acme', ITEM)).rejects.toThrow('NOT_FOUND');
    mock.item.mockResolvedValueOnce({ item: { kind: 'slides' }, access });
    await expect(loadSlidesItem('acme', ITEM)).resolves.toMatchObject({
      wsId: 'resolved-id',
      access,
    });
  });
});
