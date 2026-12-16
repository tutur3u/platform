import { beforeEach, describe, expect, it, vi } from 'vitest';

const fx = vi.hoisted(() => ({
  resolve: vi.fn(),
  store: vi.fn(),
  docsEnabled: true,
}));

vi.mock('server-only', () => ({}));
vi.mock('../../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('./access', () => ({ resolveWorkspaceItems: fx.resolve }));
vi.mock('../../workspace-items/constants', () => ({
  get WORKSPACE_ITEM_DOCS_ENABLED() {
    return fx.docsEnabled;
  },
}));
vi.mock('../../../../constants/common', () => ({
  TTR_URL: 'https://tuturuuu.com',
  TASKS_URL: 'https://tasks.tuturuuu.com',
  CALENDAR_URL: 'https://calendar.tuturuuu.com',
}));

const { MeetCallAccessError } = await import('../../lib/call-access');
const { linkWorkspaceItem } = await import('./link');

const wsId = '22222222-3333-4444-8555-666666666666';
const otherWsId = '99999999-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const meta = { app: 'calendar', itemKind: 'event', wsId, itemId };

const stored = (metadata: Record<string, unknown>) => ({
  instance: {
    id: 'instance-1',
    seriesKey: 'meeting:m1',
    meetingId: 'm1',
    activityKind: 'workspace-item' as const,
    title: 'Shared item',
    externalResourceId: itemId,
    metadata,
    isActive: true,
    createdAt: '2026-12-08T00:00:00Z',
    updatedAt: '2026-12-08T00:00:00Z',
    lastUsedAt: '2026-12-08T00:00:00Z',
  },
  createdBy: 'host-1',
});

const link = (over: Record<string, unknown> = {}) =>
  linkWorkspaceItem({
    actorId: 'host-1',
    meetingWsId: wsId,
    canManage: true,
    metadata: meta,
    externalResourceId: itemId,
    store: fx.store,
    ...over,
  });

async function refusalOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(MeetCallAccessError);
  const { status, message, code } = error as InstanceType<
    typeof MeetCallAccessError
  >;
  return { status, message, code };
}

beforeEach(() => {
  fx.docsEnabled = true;
  fx.resolve
    .mockReset()
    .mockResolvedValue([{ title: 'Standup', personal: false }]);
  fx.store
    .mockReset()
    .mockImplementation(async (input: { metadata: Record<string, unknown> }) =>
      stored(input.metadata)
    );
});

describe('linkWorkspaceItem', () => {
  it('stores only the reference, a fixed title and the item id, then returns the sharer card', async () => {
    const result = await link({
      metadata: { ...meta, itemId: itemId.toUpperCase() },
    });
    expect(fx.resolve).toHaveBeenCalledWith('host-1', [meta]);
    expect(fx.store).toHaveBeenCalledWith({
      title: 'Shared item',
      externalResourceId: itemId,
      metadata: meta,
    });
    expect(result.instance).toMatchObject({
      title: 'Shared item',
      metadata: {},
      externalResourceId: null,
      card: {
        access: 'full',
        title: 'Standup',
        href: `https://calendar.tuturuuu.com/${wsId}?eventId=${itemId}`,
      },
    });
  });

  it('refuses forbidden, missing, foreign-workspace, malformed and non-manager shares identically', async () => {
    const expected = {
      status: 403,
      message: 'Workspace item unavailable',
      code: 'workspace_item_forbidden',
    };
    fx.resolve.mockResolvedValue([null]);
    expect(await refusalOf(link())).toEqual(expected); // forbidden or missing
    fx.resolve.mockResolvedValue([{ title: 'Standup', personal: false }]);
    expect(
      await refusalOf(link({ metadata: { ...meta, wsId: otherWsId } }))
    ).toEqual(expected);
    expect(
      await refusalOf(link({ metadata: { ...meta, itemId: 'x' } }))
    ).toEqual(expected);
    expect(
      await refusalOf(link({ metadata: { ...meta, title: 'Client title' } }))
    ).toEqual(expected);
    expect(await refusalOf(link({ externalResourceId: otherWsId }))).toEqual(
      expected
    );
    expect(await refusalOf(link({ canManage: false }))).toEqual(expected);
    expect(fx.store).not.toHaveBeenCalled();
  });

  it('accepts the picker payload: an <app>:<itemId> id and an event date, never stored', async () => {
    await link({
      metadata: { ...meta, date: '2026-12-08T09:00:00.000Z' },
      externalResourceId: `calendar:${itemId.toUpperCase()}`,
    });
    expect(fx.store).toHaveBeenCalledWith({
      title: 'Shared item',
      externalResourceId: itemId,
      metadata: meta,
    });
  });

  it('refuses a payload whose id or date does not fit the reference', async () => {
    const expected = await refusalOf(link({ canManage: false }));
    for (const over of [
      { externalResourceId: `tasks:${itemId}` },
      { externalResourceId: `calendar:${otherWsId}` },
      { metadata: { ...meta, date: 42 } },
      { metadata: { ...meta, date: 'x'.repeat(65) } },
      {
        metadata: {
          app: 'tasks',
          itemKind: 'task',
          wsId,
          itemId,
          date: '2026-12-08',
        },
      },
    ])
      expect(await refusalOf(link(over))).toEqual(expected);
    expect(fx.store).not.toHaveBeenCalled();
  });

  it('answers every Doc share with one 503 while Docs is held, and shares it once enabled', async () => {
    const docs = { app: 'docs', itemKind: 'doc', wsId, itemId };
    const unavailable = {
      status: 503,
      message: 'Workspace items are not available yet',
      code: 'workspace_item_unavailable',
    };
    fx.docsEnabled = false;
    for (const over of [
      { metadata: docs },
      { metadata: docs, canManage: false },
      { metadata: { ...docs, wsId: otherWsId } },
      { metadata: { ...docs, itemId: 'crafted' }, externalResourceId: 'x' },
      { metadata: { app: 'docs' } },
    ])
      expect(await refusalOf(link(over))).toEqual(unavailable);
    expect(fx.resolve).not.toHaveBeenCalled();
    expect(fx.store).not.toHaveBeenCalled();
    // Other apps are not affected by the Docs hold.
    await link();
    expect(fx.store).toHaveBeenCalledTimes(1);
    fx.docsEnabled = true;
    await link({ metadata: docs, externalResourceId: `docs:${itemId}` });
    expect(fx.store).toHaveBeenLastCalledWith({
      title: 'Shared item',
      externalResourceId: itemId,
      metadata: docs,
    });
  });

  it('ships with Docs enabled while keeping the kill-switch path verified', async () => {
    const actual = await vi.importActual<
      typeof import('../../workspace-items/constants')
    >('../../workspace-items/constants');
    expect(actual.WORKSPACE_ITEM_DOCS_ENABLED).toBe(true);
  });

  it('never checks access for a workspace other than the meeting one', async () => {
    await refusalOf(link({ metadata: { ...meta, wsId: otherWsId } }));
    expect(fx.resolve).not.toHaveBeenCalled();
  });

  it('maps the pre-migration 22023 (400) to workspace_item_unavailable', async () => {
    fx.store.mockRejectedValue(
      new MeetCallAccessError(400, 'Activity instance action failed')
    );
    expect(await refusalOf(link())).toEqual({
      status: 503,
      message: 'Workspace items are not available yet',
      code: 'workspace_item_unavailable',
    });
  });

  it('a failed access lookup is unavailable, never a grant', async () => {
    fx.resolve.mockRejectedValue(new Error('down'));
    expect((await refusalOf(link())).status).toBe(503);
    expect(fx.store).not.toHaveBeenCalled();
  });

  it('passes other storage errors through', async () => {
    fx.store.mockRejectedValue(new MeetCallAccessError(403, 'nope'));
    expect((await refusalOf(link())).status).toBe(403);
  });
});
