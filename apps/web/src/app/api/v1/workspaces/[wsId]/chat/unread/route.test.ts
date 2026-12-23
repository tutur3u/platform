import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  options: undefined as unknown,
  rpc: vi.fn(),
  user: { id: 'me' } as { id: string } | null,
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (request: Request, auth: unknown, params: unknown) => Response,
    options: unknown
  ) => {
    mocks.options = options;
    return async (request: Request, route: { params: Promise<unknown> }) =>
      mocks.user
        ? handler(
            request,
            { supabase: null, user: mocks.user },
            await route.params
          )
        : Response.json({ error: 'Unauthorized' }, { status: 401 });
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: async (id: string) => `normalized-${id}`,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ rpc: mocks.rpc }) }),
}));

import { GET } from './route';

const SECRET = 'the secret message';
const member = (userId: string, extra = {}) => ({
  archivedAt: null,
  id: `member-${userId}`,
  lastReadAt: null,
  mutedAt: null,
  role: 'member',
  user: {
    avatarUrl: 'https://faces.example/a.png',
    displayName: `Name of ${userId}`,
    handle: 'handle',
    id: userId,
  },
  userId,
  ...extra,
});
const chat = (id: string, extra = {}) => ({
  aiEnabled: false,
  archivedAt: null,
  createdBy: 'me',
  description: 'About something private',
  id,
  latestMessage: { content: SECRET, sender: member('friend').user },
  members: [member('me'), member('friend')],
  metadata: {},
  title: `Title ${id}`,
  type: 'group',
  unreadCount: 2,
  wsId: 'ws',
  ...extra,
});

const ask = () =>
  GET(new Request('http://localhost/x') as never, {
    params: Promise.resolve({ wsId: 'ws' }),
  });
async function listed(conversations: unknown[]) {
  mocks.rpc.mockResolvedValue({ data: conversations, error: null });
  const response = await ask();
  expect(response.status).toBe(200);
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: 'me' };
  mocks.getPermissions.mockResolvedValue({ withoutPermission: () => false });
});

describe('unread chats for Home', () => {
  it('answers names and numbers, and nothing a message says', async () => {
    expect(
      await listed([
        chat('a'),
        chat('b', { title: null, type: 'direct', unreadCount: 120 }),
        chat('c', { title: null, type: 'channel' }),
      ])
    ).toEqual({
      conversations: [
        {
          id: 'a',
          name: 'Title a',
          scope: 'personal',
          type: 'group',
          unread: 2,
        },
        {
          id: 'b',
          name: 'Name of friend',
          scope: 'personal',
          type: 'direct',
          unread: 120,
        },
        {
          id: 'c',
          name: null,
          scope: 'workspaces',
          type: 'channel',
          unread: 2,
        },
      ],
      more: false,
    });
  });

  it('keeps no copy and asks for the signed-in person only', async () => {
    mocks.rpc.mockResolvedValue({ data: [chat('a')], error: null });
    const response = await ask();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const text = await response.text();
    for (const hidden of [SECRET, 'friend', 'faces', 'private'])
      expect(text).not.toContain(hidden);
    // One read, and no call that could mark something as read.
    expect(mocks.rpc.mock.calls).toEqual([
      [
        'chat_list_conversations_by_recency',
        {
          p_actor_user_id: 'me',
          p_archived: 'active',
          p_limit: 40,
          p_ws_id: 'normalized-ws',
        },
      ],
    ]);
  });

  it.each([
    ['a channel the person never joined', { members: [member('friend')] }],
    [
      'a chat the person left',
      { members: [member('me', { archivedAt: '2026-12-01' })] },
    ],
    [
      'a muted chat',
      { members: [member('me', { mutedAt: '2026-12-01' }), member('friend')] },
    ],
    ['an archived chat', { archivedAt: '2026-12-01' }],
    ['a chat that is read', { unreadCount: 0 }],
    ["a visitor's chat", { metadata: { externalChat: true } }],
  ])('leaves out %s', async (_what, extra) => {
    expect(await listed([chat('hidden', extra), chat('shown')])).toEqual({
      conversations: [
        {
          id: 'shown',
          name: 'Title shown',
          scope: 'personal',
          type: 'group',
          unread: 2,
        },
      ],
      more: false,
    });
  });

  it('names the list each chat is in, as Chat sorts them', async () => {
    const { conversations } = await listed([
      chat('a', { type: 'channel' }),
      chat('b', { metadata: { scope: 'personal' }, type: 'channel' }),
      chat('c', { metadata: { source: 'ai-chat' }, type: 'ai' }),
      chat('d', { type: 'ai' }),
    ]);
    expect(conversations.map(({ scope }: { scope: string }) => scope)).toEqual([
      'workspaces',
      'personal',
      'personal',
      'workspaces',
    ]);
  });

  it('does not give a handle as a name', async () => {
    const nameless = member('friend');
    nameless.user.displayName = nameless.user.handle;
    const { conversations } = await listed([
      chat('a', {
        members: [member('me'), nameless],
        title: null,
        type: 'direct',
      }),
    ]);
    expect(conversations[0].name).toBeNull();
  });

  it('still counts a chat that someone else muted', async () => {
    const members = [member('friend', { mutedAt: '2026-12-01' }), member('me')];
    expect((await listed([chat('a', { members })])).conversations).toHaveLength(
      1
    );
  });

  it('lists five at most and says that there are more', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const five = await listed(ids.slice(0, 5).map((id) => chat(id)));
    expect([five.conversations.length, five.more]).toEqual([5, false]);
    const six = await listed(ids.map((id) => chat(id)));
    expect(six.conversations.map(({ id }: { id: string }) => id)).toEqual(
      ids.slice(0, 5)
    );
    expect(six.more).toBe(true);
  });

  it('refuses before it reads', async () => {
    mocks.user = null;
    expect((await ask()).status).toBe(401);

    mocks.user = { id: 'me' };
    // Another workspace: the person has no membership there.
    mocks.getPermissions.mockResolvedValue(null);
    expect((await ask()).status).toBe(401);

    const withoutPermission = vi.fn(() => true);
    mocks.getPermissions.mockResolvedValue({ withoutPermission });
    expect((await ask()).status).toBe(403);
    expect(withoutPermission).toHaveBeenCalledWith('view_chat');
    expect(mocks.getPermissions).toHaveBeenCalledWith({
      user: { id: 'me' },
      wsId: 'normalized-ws',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('admits the website session only, with a limit', () => {
    expect(mocks.options).toEqual({
      rateLimit: { maxRequests: 120, windowMs: 60_000 },
      rateLimitKind: 'read',
    });
  });

  it('fails without names when the database refuses or is not ready', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect((await ask()).status).toBe(403);
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const response = await ask();
    expect(response.status).toBe(503);
    expect((await response.json()).conversations).toBeUndefined();
    log.mockRestore();
  });
});
