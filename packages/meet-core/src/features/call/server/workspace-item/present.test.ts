import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('./access', () => ({ resolveWorkspaceItems: fx.resolve }));
vi.mock('../../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
}));

const { presentInstancesForViewer, WORKSPACE_ITEM_VIEWER_MODE } =
  await import('./present');

const wsId = '22222222-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const secretTitle = 'Board minutes: layoffs';

const instance = (over: Record<string, unknown> = {}) => ({
  id: 'instance-1',
  seriesKey: 'meeting:m1',
  meetingId: 'm1',
  activityKind: 'workspace-item' as const,
  title: secretTitle,
  externalResourceId: itemId,
  metadata: { app: 'docs', itemKind: 'doc', wsId, itemId } as Record<
    string,
    unknown
  >,
  isActive: true,
  createdAt: '2026-12-08T00:00:00Z',
  updatedAt: '2026-12-08T00:00:00Z',
  lastUsedAt: '2026-12-08T00:00:00Z',
  ...over,
});

beforeEach(() => {
  fx.resolve
    .mockReset()
    .mockImplementation(async (_viewer: string, refs: unknown[]) =>
      refs.map(() => ({ title: 'Q4 plan', personal: false }))
    );
});

describe('presentInstancesForViewer', () => {
  it('ships per-viewer resolution by default', () => {
    expect(WORKSPACE_ITEM_VIEWER_MODE).toBe('per-viewer');
  });

  it('gives a viewer who can open the item a full card with a server-built link', async () => {
    const [out] = await presentInstancesForViewer('member-1', [
      { instance: instance(), createdBy: 'host-1' },
    ]);
    expect(out).toMatchObject({
      title: 'Shared item',
      externalResourceId: null,
      metadata: {},
      card: {
        access: 'full',
        app: 'docs',
        itemKind: 'doc',
        title: 'Q4 plan',
        href: `https://tuturuuu.com/${wsId}/documents/${itemId}`,
      },
    });
    expect(fx.resolve).toHaveBeenCalledWith('member-1', [
      { app: 'docs', itemKind: 'doc', wsId, itemId },
    ]);
  });

  it('gives a viewer without access a generic card with no trace of the item', async () => {
    fx.resolve.mockResolvedValue([null]);
    const [out] = await presentInstancesForViewer('member-2', [
      { instance: instance(), createdBy: 'host-1' },
    ]);
    expect(out?.card).toEqual({ access: 'generic' });
    const json = JSON.stringify(out);
    expect(json).not.toContain(wsId);
    expect(json).not.toContain(itemId);
    expect(json).not.toContain(secretTitle);
    expect(json).not.toContain('Q4 plan');
    expect(json).not.toContain('docs');
  });

  it('degrades to generic when the title cannot be shown (encrypted event)', async () => {
    fx.resolve.mockResolvedValue([{ title: null, personal: false }]);
    const [out] = await presentInstancesForViewer('host-1', [
      {
        instance: instance({
          metadata: { app: 'calendar', itemKind: 'event', wsId, itemId },
        }),
        createdBy: 'host-1',
      },
    ]);
    expect(out?.card).toEqual({ access: 'generic' });
  });

  it('degrades to generic when the lookup fails', async () => {
    fx.resolve.mockRejectedValue(new Error('down'));
    const [out] = await presentInstancesForViewer('host-1', [
      { instance: instance(), createdBy: 'host-1' },
    ]);
    expect(out?.card).toEqual({ access: 'generic' });
  });

  it('a stored reference outside the allowlist is generic and never resolved', async () => {
    const [out] = await presentInstancesForViewer('host-1', [
      {
        instance: instance({
          metadata: { app: 'docs', itemKind: 'doc', wsId, itemId, href: 'x' },
        }),
        createdBy: 'host-1',
      },
    ]);
    expect(out?.card).toEqual({ access: 'generic' });
    expect(fx.resolve).toHaveBeenCalledWith('host-1', []);
  });

  it('sharer-only fallback resolves only for the sharer', async () => {
    const items = [{ instance: instance(), createdBy: 'host-1' }];
    const [other] = await presentInstancesForViewer('member-1', items, {
      mode: 'sharer-only',
    });
    expect(other?.card).toEqual({ access: 'generic' });
    expect(fx.resolve).toHaveBeenLastCalledWith('member-1', []);
    const [sharer] = await presentInstancesForViewer('host-1', items, {
      mode: 'sharer-only',
    });
    expect(sharer?.card).toMatchObject({ access: 'full', title: 'Q4 plan' });
  });

  it('resolves the active instance first and leaves other kinds untouched', async () => {
    const board = {
      ...instance({ id: 'board-1', activityKind: 'board', title: 'Board' }),
      metadata: { cards: [] },
    };
    const inactive = instance({ id: 'wi-old', isActive: false });
    const active = instance({ id: 'wi-new', isActive: true });
    const out = await presentInstancesForViewer('member-1', [
      { instance: board as never, createdBy: 'host-1' },
      { instance: inactive, createdBy: 'host-1' },
      { instance: active, createdBy: 'host-1' },
    ]);
    expect(out[0]).toBe(board);
    expect(out.map((item) => item.id)).toEqual(['board-1', 'wi-old', 'wi-new']);
    expect(fx.resolve.mock.calls[0]?.[1]).toHaveLength(2);
  });

  it('omits the external link when standaloneOfficeKindEnabled is false', async () => {
    fx.resolve.mockResolvedValue([
      { title: 'Q4 Deck', personal: false, externalHrefEnabled: false },
    ]);
    const [out] = await presentInstancesForViewer('member-1', [
      {
        instance: instance({
          metadata: { app: 'slides', itemKind: 'deck', wsId, itemId },
        }),
        createdBy: 'host-1',
      },
    ]);
    expect(out?.card).toEqual({
      access: 'full',
      app: 'slides',
      itemKind: 'deck',
      title: 'Q4 Deck',
      href: '',
    });
  });
});
