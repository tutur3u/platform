import {
  extractChatLinks,
  pairChatLinkPreviews,
  resolveVisibleLinkPreviews,
} from './chatLinkPreviews';
import {
  computeChatSeenReceipt,
  mergeMonotonicReadCursor,
} from './chatReadReceipts';
import {
  applyJumpToNewestTap,
  applyScrollOffset,
  createInitialThreadScrollState,
  reconcileThreadListUpdate,
} from './chatScrollState';
import { buildChatThreadRows, formatChatDayLabel } from './chatThreadTimeline';
import type {
  ChatLinkPreviewData,
  ChatThreadConversation,
  ChatThreadMessage,
  ChatUserProfile,
} from './threadTypes';

const ME: ChatUserProfile = { id: 'me', displayName: 'Minh Tran' };
const ADA: ChatUserProfile = { id: 'ada', displayName: 'Ada Lovelace' };
const LINH: ChatUserProfile = { id: 'linh', displayName: 'Linh Pham' };
const BLOCKED: ChatUserProfile = {
  id: 'blocked-1',
  displayName: 'Blocked User',
};

function makeMsg(
  id: string,
  senderId: string,
  createdAt: string,
  overrides: Partial<ChatThreadMessage> = {}
): ChatThreadMessage {
  return {
    id,
    conversationId: '33333333-3333-4333-8333-333333333333',
    senderId,
    senderName: senderId === 'me' ? 'Minh Tran' : senderId,
    content: id,
    timeLabel: '',
    mine: senderId === 'me',
    kind: 'user',
    deliveryStatus: 'sent',
    createdAt,
    ...overrides,
  };
}

function makeConv(
  kind: ChatThreadConversation['kind'],
  members: { user: ChatUserProfile; lastReadAt?: string | null }[]
): ChatThreadConversation {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    wsId: 'ws-1',
    kind,
    members: members.map((entry) => ({
      id: `m-${entry.user.id}`,
      conversationId: '33333333-3333-4333-8333-333333333333',
      userId: entry.user.id,
      user: entry.user,
      role: 'member',
      lastReadAt: entry.lastReadAt ?? null,
    })),
  };
}

describe('chatThreadTimeline — day dividers across time zones, midnight, and DST', () => {
  it('splits days around local midnight in the viewer time zone', () => {
    // 2026-11-20T04:59:59Z is 2026-11-19 23:59:59 in America/New_York (EST, UTC-5)
    // 2026-11-20T05:00:00Z is 2026-11-20 00:00:00 in America/New_York
    const messages = [
      makeMsg('before-midnight', 'ada', '2026-11-20T04:59:59Z'),
      makeMsg('at-midnight', 'ada', '2026-11-20T05:00:00Z'),
    ];

    const nyRows = buildChatThreadRows(messages, {
      currentUserId: 'me',
      timeZone: 'America/New_York',
      now: new Date('2026-11-20T15:00:00Z'),
    });
    const nyDays = nyRows.filter((row) => row.kind === 'day');
    expect(nyDays.map((row) => row.id)).toEqual([
      'day-2026-11-19',
      'day-2026-11-20',
    ]);
    expect(nyDays.map((row) => row.label)).toEqual(['Yesterday', 'Today']);

    // In Asia/Ho_Chi_Minh (UTC+7), both timestamps are on 2026-11-20 (11:59 and 12:00).
    const vnRows = buildChatThreadRows(messages, {
      currentUserId: 'me',
      timeZone: 'Asia/Ho_Chi_Minh',
      now: new Date('2026-11-20T15:00:00Z'),
    });
    const vnDays = vnRows.filter((row) => row.kind === 'day');
    expect(vnDays.map((row) => row.id)).toEqual(['day-2026-11-20']);
    expect(vnDays.map((row) => row.label)).toEqual(['Today']);
  });

  it('handles DST spring-forward and fall-back transitions without shifting day dividers', () => {
    // America/New_York spring forward: 2026-03-08 01:59 EST (06:59Z) -> 03:00 EDT (07:00Z)
    // Next midnight is 2026-03-09 00:00 EDT = 2026-03-09T04:00:00Z
    const springRows = buildChatThreadRows(
      [
        makeMsg('pre-spring', 'ada', '2026-03-08T06:59:00Z'),
        makeMsg('post-spring', 'ada', '2026-03-08T07:01:00Z'),
        makeMsg('late-spring-day', 'ada', '2026-03-09T03:59:59Z'),
        makeMsg('next-day-edt', 'ada', '2026-03-09T04:00:00Z'),
      ],
      {
        currentUserId: 'me',
        timeZone: 'America/New_York',
        now: new Date('2026-03-09T12:00:00Z'),
      }
    );
    const springDays = springRows.filter((row) => row.kind === 'day');
    expect(springDays.map((row) => row.id)).toEqual([
      'day-2026-03-08',
      'day-2026-03-09',
    ]);
    // 2 minutes real elapsed across spring-forward stays in the same 5-minute sender group.
    const springMsgs = springRows.filter((row) => row.kind === 'message');
    expect(springMsgs[0]?.startsGroup).toBe(true);
    expect(springMsgs[1]?.startsGroup).toBe(false);

    // America/New_York fall back: 2026-11-01 01:59 EDT (05:59Z) -> 01:00 EST (06:00Z)
    // Next midnight is 2026-11-02 00:00 EST = 2026-11-02T05:00:00Z
    const fallRows = buildChatThreadRows(
      [
        makeMsg('first-1am', 'ada', '2026-11-01T05:30:00Z'),
        makeMsg('second-1am', 'ada', '2026-11-01T06:30:00Z'),
        makeMsg('late-fall-day', 'ada', '2026-11-02T04:59:59Z'),
        makeMsg('next-day-est', 'ada', '2026-11-02T05:00:00Z'),
      ],
      {
        currentUserId: 'me',
        timeZone: 'America/New_York',
        now: new Date('2026-11-02T12:00:00Z'),
      }
    );
    const fallDays = fallRows.filter((row) => row.kind === 'day');
    expect(fallDays.map((row) => row.id)).toEqual([
      'day-2026-11-01',
      'day-2026-11-02',
    ]);
  });

  it('places unread divider once before first unread non-self message and omits blocked senders', () => {
    const rows = buildChatThreadRows(
      [
        makeMsg('m1', 'ada', '2026-11-20T09:00:00Z'),
        makeMsg('m2', 'me', '2026-11-20T09:01:00Z'),
        makeMsg('blocked-msg', 'blocked-1', '2026-11-21T08:00:00Z'),
        makeMsg('m3', 'ada', '2026-11-21T09:00:00Z'),
        makeMsg('m4', 'ada', '2026-11-21T09:02:00Z'),
      ],
      {
        currentUserId: 'me',
        lastReadAt: '2026-11-20T10:00:00Z',
        blockedUserIds: ['blocked-1'],
        timeZone: 'UTC',
        now: new Date('2026-11-21T12:00:00Z'),
      }
    );

    expect(rows.map((r) => r.kind)).toEqual([
      'day',
      'message',
      'message',
      'day',
      'unread',
      'message',
      'message',
    ]);
    expect(rows.some((r) => r.id === 'blocked-msg')).toBe(false);
    const unreadMsgs = rows.filter((r) => r.kind === 'message').slice(2);
    expect(unreadMsgs[0]?.startsGroup).toBe(true);
    expect(unreadMsgs[1]?.startsGroup).toBe(false);
  });

  it('formats same-year and previous-year day labels without crashing', () => {
    const now = new Date('2026-11-20T12:00:00Z');
    const sameYear = formatChatDayLabel(
      { year: 2026, month: 5, day: 10 },
      { timeZone: 'UTC', locale: 'en', now }
    );
    const prevYear = formatChatDayLabel(
      { year: 2025, month: 5, day: 10 },
      { timeZone: 'UTC', locale: 'en', now }
    );
    expect(sameYear).not.toContain('2026');
    expect(prevYear).toContain('2025');
  });
});

describe('chatReadReceipts', () => {
  it('returns only non-blocked readers at or past the viewer newest synced message', () => {
    const messages = [
      makeMsg('m1', 'ada', '2026-11-20T09:00:00Z'),
      makeMsg('m2', 'me', '2026-11-20T09:05:00Z'),
    ];
    const conv = makeConv('channel', [
      { user: ME, lastReadAt: '2026-11-20T09:05:00Z' },
      { user: ADA, lastReadAt: '2026-11-20T09:06:00Z' },
      { user: LINH, lastReadAt: '2026-11-20T09:04:59Z' },
      { user: BLOCKED, lastReadAt: '2026-11-20T09:10:00Z' },
    ]);

    const receipt = computeChatSeenReceipt({
      conversation: conv,
      chronologicalMessages: messages,
      currentUserId: 'me',
      blockedUserIds: ['blocked-1'],
    });
    expect(receipt).toEqual({ messageId: 'm2', readers: [ADA] });
  });

  it('returns null for AI chats, pending sends, deleted messages, and replied-after messages', () => {
    const convAi = makeConv('ai', [
      { user: ME },
      { user: ADA, lastReadAt: '2030-01-01T00:00:00Z' },
    ]);
    const convDirect = makeConv('direct', [
      { user: ME },
      { user: ADA, lastReadAt: '2030-01-01T00:00:00Z' },
    ]);

    expect(
      computeChatSeenReceipt({
        conversation: convAi,
        chronologicalMessages: [makeMsg('m1', 'me', '2026-11-20T09:00:00Z')],
        currentUserId: 'me',
      })
    ).toBeNull();

    expect(
      computeChatSeenReceipt({
        conversation: convDirect,
        chronologicalMessages: [
          makeMsg('m1', 'me', '2026-11-20T09:00:00Z', {
            deliveryStatus: 'sending',
          }),
        ],
        currentUserId: 'me',
      })
    ).toBeNull();

    expect(
      computeChatSeenReceipt({
        conversation: convDirect,
        chronologicalMessages: [
          makeMsg('m1', 'me', '2026-11-20T09:00:00Z', { deleted: true }),
        ],
        currentUserId: 'me',
      })
    ).toBeNull();

    expect(
      computeChatSeenReceipt({
        conversation: convDirect,
        chronologicalMessages: [
          makeMsg('m1', 'me', '2026-11-20T09:00:00Z'),
          makeMsg('m2', 'ada', '2026-11-20T09:01:00Z'),
        ],
        currentUserId: 'me',
      })
    ).toBeNull();
  });

  it('moves read cursors forward only', () => {
    expect(
      mergeMonotonicReadCursor('2026-11-20T09:05:00Z', '2026-11-20T09:10:00Z')
    ).toBe('2026-11-20T09:10:00Z');
    expect(
      mergeMonotonicReadCursor('2026-11-20T09:10:00Z', '2026-11-20T09:05:00Z')
    ).toBe('2026-11-20T09:10:00Z');
  });
});

describe('chatLinkPreviews', () => {
  it('extracts checked http(s) links deduplicated and capped at 5', () => {
    const urls = extractChatLinks(
      'See https://a.example/x, (https://b.example/y) and https://a.example/x. ' +
        'ftp://c.example javascript:alert(1) https://c.example https://d.example ' +
        'https://e.example https://f.example'
    );
    expect(urls).toEqual([
      'https://a.example/x',
      'https://b.example/y',
      'https://c.example',
      'https://d.example',
      'https://e.example',
    ]);
  });

  it('pairs server previews by position for redirects and falls back to URL matching', () => {
    const redirected: ChatLinkPreviewData = {
      url: 'https://www.docs.example/guide',
      title: 'Guide',
    };
    const bare: ChatLinkPreviewData = {
      url: 'https://b.example/',
      title: 'B',
    };

    expect(
      pairChatLinkPreviews(
        [
          'https://docs.example/guide',
          'https://docs.example/guide#intro',
          'https://b.example',
        ],
        [redirected, bare]
      )
    ).toEqual({
      'https://docs.example/guide': redirected,
      'https://docs.example/guide#intro': redirected,
      'https://b.example': bare,
    });

    expect(
      pairChatLinkPreviews(['https://a.example', 'https://b.example'], [bare])
    ).toEqual({
      'https://b.example': bare,
    });

    expect(
      resolveVisibleLinkPreviews(
        'Check https://docs.example/guide and https://empty.example',
        [redirected, { url: 'https://empty.example', error: 'blocked' }]
      )
    ).toEqual([redirected]);
  });
});

describe('chatScrollState', () => {
  it('keeps place when older messages load and jumps only when at newest or button tapped', () => {
    let state = createInitialThreadScrollState();

    // Initial load: m3 (newest), m2 (oldest)
    let step = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m3', 'm2'],
    });
    state = step.state;
    expect(step.shouldJumpToNewest).toBe(false);
    expect(state.isAtNewest).toBe(true);

    // User scrolls up to read older history
    state = applyScrollOffset(state, 240);
    expect(state.isAtNewest).toBe(false);

    // Older page loads (m1 appended at older end): MUST NOT jump
    step = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m3', 'm2', 'm1'],
    });
    state = step.state;
    expect(step.shouldJumpToNewest).toBe(false);
    expect(state.pendingNewCount).toBe(0);

    // New message m4 arrives while scrolled up: MUST NOT jump, increments count
    step = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m4', 'm3', 'm2', 'm1'],
    });
    state = step.state;
    expect(step.shouldJumpToNewest).toBe(false);
    expect(state.pendingNewCount).toBe(1);

    // User taps Jump-to-Newest button
    step = applyJumpToNewestTap(state, 'm4');
    state = step.state;
    expect(step.shouldJumpToNewest).toBe(true);
    expect(state.isAtNewest).toBe(true);
    expect(state.pendingNewCount).toBe(0);

    // New message m5 arrives while already at newest: jumps to newest
    step = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m5', 'm4', 'm3', 'm2', 'm1'],
    });
    expect(step.shouldJumpToNewest).toBe(true);
    expect(step.state.pendingNewCount).toBe(0);
  });

  it('preserves scrolled-up position across transient empty reload, does not count deleted/blocked heads as new, and counts a streamed AI reply once', () => {
    let state = createInitialThreadScrollState();
    state = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m4', 'm3', 'm2'],
    }).state;
    state = applyScrollOffset(state, 280);
    expect(state.isAtNewest).toBe(false);

    // Transient empty reload keeps scrolled-up state and lastSeenNewestId.
    state = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: [],
    }).state;
    expect(state.isAtNewest).toBe(false);
    expect(state.lastSeenNewestId).toBe('m4');

    // Reload finishes with same messages -> still scrolled up, 0 new.
    state = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m4', 'm3', 'm2'],
    }).state;
    expect(state.isAtNewest).toBe(false);
    expect(state.pendingNewCount).toBe(0);

    // Head m4 is deleted or its sender is blocked -> m3 becomes head, MUST NOT add "+1 new message".
    state = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m3', 'm2'],
    }).state;
    expect(state.isAtNewest).toBe(false);
    expect(state.pendingNewCount).toBe(0);

    // Streamed AI reply starts while scrolled up -> pendingNewCount becomes 1.
    state = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m3', 'm2'],
      streamingActive: true,
    }).state;
    expect(state.pendingNewCount).toBe(1);

    // Stream finishes and persisted message m5 arrives -> still 1 (NOT 2).
    state = reconcileThreadListUpdate(state, {
      messageIdsNewestFirst: ['m5', 'm3', 'm2'],
      streamingActive: false,
    }).state;
    expect(state.pendingNewCount).toBe(1);
  });
});
