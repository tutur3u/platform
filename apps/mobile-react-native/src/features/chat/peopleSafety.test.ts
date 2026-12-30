import {
  buildReportDraft,
  filterVisibleConversationPreviews,
  filterVisibleDirectoryUsers,
  filterVisibleFriendRequests,
  filterVisibleMessages,
  filterVisibleReplyTarget,
  filterVisibleSharedContent,
  filterVisibleTypingUserIds,
  formatConversationTitle,
  formatPersonName,
  isChatBlockedError,
  isDirectComposerBlocked,
  isRateLimitedError,
  isServerConversationId,
  isValidFriendRequestEmail,
  resolveDirectPeer,
  resolveSafeHttpUrl,
  resolveSafeHttpsUrl,
  stripBlockedReactions,
} from './peopleSafety';
import {
  CHAT_REPORT_MAX_DETAILS_LENGTH,
  type ChatConversationDetail,
  type ChatDetailsMessageItem,
  type ChatFriendRequestsData,
  type ChatSharedContentData,
  type ChatUserProfile,
} from './peopleTypes';

const SERVER_UUID = '11111111-2222-4333-8444-555555555555';

const ADA: ChatUserProfile = { id: 'ada', displayName: 'Ada Lovelace' };
const GRACE: ChatUserProfile = { id: 'grace', displayName: 'Grace Hopper' };
const ME: ChatUserProfile = { id: 'me', displayName: 'Me' };

describe('peopleSafety', () => {
  it('formats person names with localized fallback for empty or whitespace names', () => {
    expect(formatPersonName({ displayName: '  Ada  ' }, 'Unknown')).toBe('Ada');
    expect(formatPersonName({ displayName: '   ' }, 'Unknown')).toBe('Unknown');
    expect(formatPersonName({ displayName: null }, 'Không rõ')).toBe(
      'Không rõ'
    );
    expect(formatPersonName(null, 'Unknown')).toBe('Unknown');
  });

  it('formats conversation titles matching Flutter ChatConversation.displayTitle', () => {
    expect(
      formatConversationTitle(
        { title: '  Studio  ', kind: 'direct', members: [] },
        'Untitled chat'
      )
    ).toBe('Studio');
    expect(
      formatConversationTitle(
        { title: null, kind: 'ai', members: [] },
        'Untitled chat'
      )
    ).toBe('Mira');
    expect(
      formatConversationTitle(
        {
          title: '',
          kind: 'group',
          members: [
            {
              id: '1',
              conversationId: 'c',
              userId: 'ada',
              user: ADA,
              role: 'member',
            },
            {
              id: '2',
              conversationId: 'c',
              userId: 'grace',
              user: GRACE,
              role: 'member',
            },
          ],
        },
        'Untitled chat'
      )
    ).toBe('Ada Lovelace, Grace Hopper');
    expect(
      formatConversationTitle(
        { title: null, kind: 'channel', members: [] },
        'Untitled chat'
      )
    ).toBe('Untitled chat');
  });

  it('resolves direct peer only for non-readonly server UUID direct chats', () => {
    const direct: ChatConversationDetail = {
      id: SERVER_UUID,
      kind: 'direct',
      memberCount: 2,
      members: [
        {
          id: 'm1',
          conversationId: SERVER_UUID,
          userId: 'me',
          user: ME,
          role: 'member',
        },
        {
          id: 'm2',
          conversationId: SERVER_UUID,
          userId: 'ada',
          user: ADA,
          role: 'member',
        },
      ],
    };

    expect(isServerConversationId(SERVER_UUID)).toBe(true);
    expect(isServerConversationId('local-1')).toBe(false);
    expect(resolveDirectPeer(direct, 'me')?.id).toBe('ada');
    expect(resolveDirectPeer({ ...direct, id: 'local-1' }, 'me')).toBeNull();
    expect(resolveDirectPeer({ ...direct, kind: 'group' }, 'me')).toBeNull();
    expect(
      resolveDirectPeer({ ...direct, isReadOnlyAgent: true }, 'me')
    ).toBeNull();
    expect(resolveDirectPeer(direct, null)).toBeNull();
  });

  it('hides blocked senders from messages, strips blocked reactions, and drops empty reactions', () => {
    const blocked = new Set(['ada']);
    const messages: ChatDetailsMessageItem[] = [
      {
        id: 'm1',
        senderId: 'ada',
        senderName: 'Ada Lovelace',
        content: 'Blocked text',
        timeLabel: '10:00',
        mine: false,
        deliveryStatus: 'sent',
      },
      {
        id: 'm2',
        senderId: 'grace',
        senderName: 'Grace Hopper',
        content: 'Visible text',
        timeLabel: '10:01',
        mine: false,
        deliveryStatus: 'sent',
        reactions: [
          { emoji: 'like', count: 2, userIds: ['ada', 'me'] },
          { emoji: 'party', count: 1, userIds: ['ada'] },
        ],
      },
    ];

    const visible = filterVisibleMessages(messages, blocked);
    expect(visible.map((m) => m.id)).toEqual(['m2']);
    expect(visible[0]?.reactions).toEqual([
      { emoji: 'like', count: 1, userIds: ['me'] },
    ]);
    expect(
      stripBlockedReactions(
        [{ emoji: 'wave', count: 1, userIds: ['me'] }],
        blocked
      )
    ).toEqual([{ emoji: 'wave', count: 1, userIds: ['me'] }]);
  });

  it('hides blocked people from directory, friend requests, shared content, previews, typing, and reply targets', () => {
    const blocked = new Set(['ada']);

    expect(
      filterVisibleDirectoryUsers([ADA, GRACE], blocked).map((u) => u.id)
    ).toEqual(['grace']);

    const requests: ChatFriendRequestsData = {
      incoming: [
        {
          id: 'r1',
          requesterUserId: 'ada',
          recipientUserId: 'me',
          requester: ADA,
          recipient: ME,
          status: 'pending',
        },
        {
          id: 'r2',
          requesterUserId: 'grace',
          recipientUserId: 'me',
          requester: GRACE,
          recipient: ME,
          status: 'pending',
        },
      ],
      outgoing: [
        {
          id: 'r3',
          requesterUserId: 'me',
          recipientUserId: 'ada',
          requester: ME,
          recipient: ADA,
          status: 'pending',
        },
      ],
      accepted: [
        {
          id: 'r4',
          requesterUserId: 'me',
          recipientUserId: 'grace',
          requester: ME,
          recipient: GRACE,
          status: 'accepted',
        },
      ],
    };
    const visibleRequests = filterVisibleFriendRequests(requests, blocked);
    expect(visibleRequests.incoming.map((r) => r.id)).toEqual(['r2']);
    expect(visibleRequests.outgoing).toEqual([]);
    expect(visibleRequests.accepted.map((r) => r.id)).toEqual(['r4']);

    const shared: ChatSharedContentData = {
      photos: [
        { id: 'p1', filename: 'a.png', uploaderId: 'ada' },
        { id: 'p2', filename: 'g.png', uploaderId: 'grace' },
      ],
      files: [{ id: 'f1', filename: 'secret.pdf', uploaderId: 'ada' }],
      links: [
        { messageId: 'm1', url: 'https://blocked.example', senderId: 'ada' },
        { messageId: 'm2', url: 'https://ok.example', senderId: 'grace' },
      ],
    };
    const visibleShared = filterVisibleSharedContent(shared, blocked);
    expect(visibleShared.photos.map((p) => p.id)).toEqual(['p2']);
    expect(visibleShared.files).toEqual([]);
    expect(visibleShared.links.map((l) => l.messageId)).toEqual(['m2']);

    const previews = filterVisibleConversationPreviews(
      [
        { id: 'g1', latestMessageSenderId: 'ada', preview: 'secret from ada' },
        {
          id: 'g2',
          latestMessageSenderId: 'grace',
          preview: 'hello from grace',
        },
      ],
      blocked
    );
    expect(previews[0]?.preview).toBe('');
    expect(previews[1]?.preview).toBe('hello from grace');

    expect(
      Array.from(filterVisibleTypingUserIds(new Set(['ada', 'grace']), blocked))
    ).toEqual(['grace']);

    expect(
      filterVisibleReplyTarget({ senderId: 'ada', deleted: false }, blocked)
    ).toBeNull();
    expect(
      filterVisibleReplyTarget({ senderId: 'grace', deleted: true }, blocked)
    ).toBeNull();
    expect(
      filterVisibleReplyTarget({ senderId: 'grace', deleted: false }, blocked)
    ).toEqual({ senderId: 'grace', deleted: false });

    const direct: ChatConversationDetail = {
      id: SERVER_UUID,
      kind: 'direct',
      memberCount: 2,
      members: [
        {
          id: 'm1',
          conversationId: SERVER_UUID,
          userId: 'me',
          user: ME,
          role: 'member',
        },
        {
          id: 'm2',
          conversationId: SERVER_UUID,
          userId: 'ada',
          user: ADA,
          role: 'member',
        },
      ],
    };
    expect(isDirectComposerBlocked(direct, blocked)).toBe(true);
    expect(
      isDirectComposerBlocked(direct, new Set(), new Set([SERVER_UUID]))
    ).toBe(true);
    expect(isDirectComposerBlocked({ ...direct, kind: 'group' }, blocked)).toBe(
      false
    );
  });

  it('builds wire-compatible report drafts and checks errors and https-only URLs', () => {
    const longDetails = 'a'.repeat(CHAT_REPORT_MAX_DETAILS_LENGTH + 25);
    const msgDraft = buildReportDraft({
      subject: ADA,
      message: { id: 'msg-1', conversationId: SERVER_UUID },
      reason: 'harassment',
      details: `  ${longDetails}  `,
      offerBlock: true,
      alsoBlock: true,
    });
    expect(msgDraft).toEqual({
      subjectType: 'message',
      conversationId: SERVER_UUID,
      messageId: 'msg-1',
      reason: 'harassment',
      details: 'a'.repeat(CHAT_REPORT_MAX_DETAILS_LENGTH),
      alsoBlock: true,
    });

    const userDraft = buildReportDraft({
      subject: ADA,
      reason: 'spam',
      details: '   ',
      offerBlock: false,
      alsoBlock: true,
    });
    expect(userDraft).toEqual({
      subjectType: 'user',
      reportedUserId: 'ada',
      reason: 'spam',
      alsoBlock: false,
    });

    expect(isRateLimitedError({ statusCode: 429 })).toBe(true);
    expect(isRateLimitedError({ statusCode: 500 })).toBe(false);
    expect(isChatBlockedError({ statusCode: 403, code: 'chat_blocked' })).toBe(
      true
    );
    expect(isChatBlockedError({ statusCode: 403, code: 'forbidden' })).toBe(
      false
    );

    expect(resolveSafeHttpUrl('https://tuturuuu.com/docs')).toBe(
      'https://tuturuuu.com/docs'
    );
    expect(resolveSafeHttpUrl('http://tuturuuu.com/docs')).toBe(
      'http://tuturuuu.com/docs'
    );
    expect(resolveSafeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(resolveSafeHttpsUrl('https://tuturuuu.com/docs')).toBe(
      'https://tuturuuu.com/docs'
    );
    expect(resolveSafeHttpsUrl('http://tuturuuu.com/docs')).toBeNull();
    expect(resolveSafeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(resolveSafeHttpsUrl('https://user:pass@tuturuuu.com')).toBeNull();

    expect(isValidFriendRequestEmail('ada@example.com')).toBe(true);
    expect(isValidFriendRequestEmail('not-an-email')).toBe(false);
  });
});
