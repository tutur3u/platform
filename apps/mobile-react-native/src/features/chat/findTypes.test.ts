import {
  CHAT_SEARCH_MAX_CONVERSATIONS,
  conversationMatchesChatFilters,
  filterContactableDirectoryPeople,
  filterVisibleSearchMessages,
  formatChatSearchMessagePreview,
  isPlainTextQueryReady,
  matchLocalConversations,
  matchPlainTextSearch,
  requiresChatParticipants,
  resolveChatConversationTitle,
  resolveChatPersonName,
  resolveChatSenderName,
  toggleChatTypeFilter,
  type ChatDirectoryPerson,
  type ChatSearchConversationHit,
  type ChatSearchMessageHit,
} from './findTypes';

describe('chat findTypes pure helpers', () => {
  it('enforces the >= 1 floor when toggling conversation type filters', () => {
    const start = ['channel', 'direct', 'group', 'ai'] as const;
    const after1 = toggleChatTypeFilter(start, 'channel');
    expect(after1).toEqual(['direct', 'group', 'ai']);

    const after2 = toggleChatTypeFilter(after1, 'ai');
    const after3 = toggleChatTypeFilter(after2, 'group');
    expect(after3).toEqual(['direct']);

    // Attempting to deselect the final remaining type must keep it selected.
    expect(toggleChatTypeFilter(after3, 'direct')).toEqual(['direct']);

    // Adding a type back preserves canonical order.
    expect(toggleChatTypeFilter(after3, 'channel')).toEqual([
      'channel',
      'direct',
    ]);
  });

  it('matches workspace and personal scopes with type filters', () => {
    const allTypes = ['channel', 'direct', 'group', 'ai'] as const;
    expect(
      conversationMatchesChatFilters(
        { kind: 'channel' },
        { scope: 'workspaces', typeFilters: allTypes }
      )
    ).toBe(true);
    expect(
      conversationMatchesChatFilters(
        { kind: 'ai' },
        { scope: 'workspaces', typeFilters: allTypes }
      )
    ).toBe(true);
    expect(
      conversationMatchesChatFilters(
        { kind: 'direct' },
        { scope: 'workspaces', typeFilters: allTypes }
      )
    ).toBe(false);
    expect(
      conversationMatchesChatFilters(
        { kind: 'group' },
        { scope: 'personal', typeFilters: allTypes }
      )
    ).toBe(true);
    expect(
      conversationMatchesChatFilters(
        { kind: 'direct' },
        { scope: 'personal', typeFilters: ['group'] }
      )
    ).toBe(false);
  });

  it('matches plain text with diacritic folding and never treats input as regex', () => {
    expect(matchPlainTextSearch('Lĩnh ops', 'linh')).toBe(true);
    expect(matchPlainTextSearch('Design review', '.*')).toBe(false);
    expect(matchPlainTextSearch('Design review', '[a-z]+')).toBe(false);
    expect(matchPlainTextSearch('Design review', '(design|ops)')).toBe(false);
    expect(matchPlainTextSearch('Release [v2]+ (final)', '[v2]+')).toBe(true);
    expect(matchPlainTextSearch('Wildcard .* literal', '.*')).toBe(true);
    expect(matchPlainTextSearch('Anything', '   ')).toBe(false);
  });

  it('caps local conversation title matches at 8 rows', () => {
    const conversations: ChatSearchConversationHit[] = Array.from(
      { length: 12 },
      (_, index) => ({
        id: `c-${index + 1}`,
        title: `Ops channel ${index + 1}`,
        kind: 'channel',
      })
    );
    const matches = matchLocalConversations(
      conversations,
      'ops',
      'Untitled chat'
    );
    expect(matches).toHaveLength(CHAT_SEARCH_MAX_CONVERSATIONS);
    expect(matches[0]?.id).toBe('c-1');
    expect(matches[7]?.id).toBe('c-8');
  });

  it('filters blocked and non-contactable people from directory lists', () => {
    const people: ChatDirectoryPerson[] = [
      { id: 'u-1', displayName: 'Lan', handle: '@lan' },
      { id: 'u-2', displayName: 'Blocked By Set', handle: '@blocked' },
      { id: 'u-3', displayName: 'Blocked Flag', blocked: true },
      { id: 'u-4', displayName: 'Cannot Contact', canContact: false },
      { id: 'u-1', displayName: 'Lan Duplicate', handle: '@lan' },
    ];
    const visible = filterContactableDirectoryPeople(people, new Set(['u-2']));
    expect(visible.map((p) => p.id)).toEqual(['u-1']);
  });

  it('filters blocked senders from message search results', () => {
    const hits: ChatSearchMessageHit[] = [
      {
        id: 'm-1',
        conversationId: 'c-1',
        senderId: 'u-blocked',
        senderName: 'Ada',
        kind: 'user',
        content: 'Hidden',
      },
      {
        id: 'm-2',
        conversationId: 'c-1',
        senderId: 'u-flag',
        senderName: 'Flagged',
        senderBlocked: true,
        kind: 'user',
        content: 'Hidden flag',
      },
      {
        id: 'm-3',
        conversationId: 'c-1',
        senderId: 'u-ok',
        senderName: 'Grace',
        kind: 'user',
        content: 'Visible',
      },
    ];
    expect(
      filterVisibleSearchMessages(hits, new Set(['u-blocked'])).map((m) => m.id)
    ).toEqual(['m-3']);
  });

  it('resolves person, sender, conversation titles, and message previews like Flutter', () => {
    expect(requiresChatParticipants('direct')).toBe(true);
    expect(requiresChatParticipants('group')).toBe(true);
    expect(requiresChatParticipants('channel')).toBe(false);
    expect(requiresChatParticipants('ai')).toBe(false);
    expect(isPlainTextQueryReady('a')).toBe(false);
    expect(isPlainTextQueryReady(' ab ')).toBe(true);

    expect(resolveChatPersonName('  ', 'Unknown')).toBe('Unknown');
    expect(resolveChatPersonName('  ', 'Không rõ')).toBe('Không rõ');
    expect(
      resolveChatSenderName({ kind: 'assistant', senderName: '' }, 'Unknown')
    ).toBe('Mira');
    expect(
      resolveChatSenderName({ kind: 'user', senderName: '' }, 'Unknown')
    ).toBe('Unknown');

    expect(
      resolveChatConversationTitle({ kind: 'ai', title: '' }, 'Untitled chat')
    ).toBe('Mira');
    expect(
      resolveChatConversationTitle(
        {
          kind: 'group',
          title: '',
          memberNames: ['An', 'Binh', 'Chi', 'Dung'],
        },
        'Untitled chat'
      )
    ).toBe('An, Binh, Chi');
    expect(
      resolveChatConversationTitle(
        { kind: 'channel', title: ' ' },
        'Untitled chat'
      )
    ).toBe('Untitled chat');

    expect(
      formatChatSearchMessagePreview(
        { content: 'ignored', deleted: true },
        'Message deleted',
        (n) => `${n} attachments`
      )
    ).toBe('Message deleted');
    expect(
      formatChatSearchMessagePreview(
        { content: '**Hello**   `world`' },
        'Message deleted',
        (n) => `${n} attachments`
      )
    ).toBe('Hello world');
    expect(
      formatChatSearchMessagePreview(
        { content: '', attachmentFilenames: ['spec.pdf'] },
        'Message deleted',
        (n) => `${n} attachments`
      )
    ).toBe('spec.pdf');
    expect(
      formatChatSearchMessagePreview(
        { content: '', attachmentFilenames: ['a.png', 'b.png'] },
        'Message deleted',
        (n) => `${n} attachments`
      )
    ).toBe('2 attachments');
  });
});
