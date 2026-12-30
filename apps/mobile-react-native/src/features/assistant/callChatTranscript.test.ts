import { getMessages } from '../../l10n';
import {
  extractSafeLinkFromToolOutput,
  extractSafeLinksFromPlainText,
  formatPlainToolSummary,
  hasLiveTranscriptContent,
  mergeLiveTranscriptEntries,
  resolveStageCardSummary,
} from './callChatTranscript';
import type {
  AssistantLiveCompletedTurn,
  AssistantLiveHistoryMessage,
} from './callChatTypes';

describe('callChatTranscript', () => {
  it('merges history and pending turns in conversational order without duplicates across retry timestamps', () => {
    const history: AssistantLiveHistoryMessage[] = [
      {
        id: 'second-user',
        liveTurnId: 'live-200',
        role: 'user',
        parts: [{ type: 'text', text: 'Second question' }],
        createdAtMs: 200,
      },
      {
        id: 'second-assistant',
        liveTurnId: 'live-200',
        role: 'assistant',
        parts: [{ type: 'text', text: 'Second answer' }],
        createdAtMs: 200,
      },
      {
        id: 'first-assistant',
        liveTurnId: 'live-100',
        role: 'assistant',
        parts: [{ type: 'text', text: 'First answer' }],
        // Retry timestamp intentionally later than live-200.
        createdAtMs: 300,
      },
    ];

    const pending: AssistantLiveCompletedTurn[] = [
      {
        id: 'live-100',
        userText: 'First question',
        assistantText: 'First answer',
        parts: [{ type: 'text', text: 'First answer' }],
        createdAtMs: 100,
      },
    ];

    const entries = mergeLiveTranscriptEntries({
      scopeKey: 'u1:ws1',
      conversationId: 'chat-1',
      chatScopeKey: 'u1:ws1',
      chatConversationId: 'chat-1',
      liveScopeKey: 'u1:ws1',
      liveConversationId: 'chat-1',
      historyMessages: history,
      completedTurns: pending,
      userTranscript: 'Current question',
      assistantTranscript: 'Current answer',
    });

    expect(
      entries.map((entry) =>
        entry.text.length > 0 ? entry.text : entry.transcript
      )
    ).toEqual([
      'First question',
      'First answer',
      'Second question',
      'Second answer',
      'Current question',
      'Current answer',
    ]);
  });

  it('never leaks history, turns, or drafts from another account, workspace, conversation, or call', () => {
    const history: AssistantLiveHistoryMessage[] = [
      {
        id: 'm1',
        role: 'user',
        text: 'Private note from another workspace',
        scopeKey: 'u1:ws-other',
        conversationId: 'chat-1',
      },
      {
        id: 'm2',
        role: 'user',
        text: 'Private note from another conversation',
        scopeKey: 'u1:ws1',
        conversationId: 'chat-other',
      },
    ];

    expect(
      hasLiveTranscriptContent({
        scopeKey: 'u1:ws1',
        conversationId: 'chat-1',
        callId: 'call-2',
        chatScopeKey: 'u2:ws2',
        chatConversationId: 'chat-1',
        liveScopeKey: 'u1:ws1',
        liveConversationId: 'chat-1',
        liveCallId: 'call-1',
        historyMessages: [
          { id: 'm0', role: 'user', text: 'Other account history' },
        ],
        completedTurns: [
          { id: 'live-1', userText: 'Older call turn', callId: 'call-1' },
        ],
        userTranscript: 'Older call draft',
      })
    ).toBe(false);

    expect(
      mergeLiveTranscriptEntries({
        scopeKey: 'u1:ws1',
        conversationId: 'chat-1',
        chatScopeKey: 'u1:ws1',
        chatConversationId: 'chat-1',
        liveScopeKey: 'u1:ws1',
        liveConversationId: 'chat-1',
        historyMessages: history,
      })
    ).toEqual([]);

    // Data that does not say whose it is counts as someone else's.
    expect(
      hasLiveTranscriptContent({
        scopeKey: 'u1:ws1',
        conversationId: 'chat-1',
        chatScopeKey: null,
        chatConversationId: null,
        liveScopeKey: null,
        liveConversationId: null,
        historyMessages: [{ id: 'm3', role: 'user', text: 'Whose is this?' }],
        userTranscript: 'And this?',
      })
    ).toBe(false);

    // Missing liveCallId when active callId is set must not match.
    expect(
      hasLiveTranscriptContent({
        scopeKey: 'u1:ws1',
        conversationId: 'chat-1',
        callId: 'call-2',
        chatScopeKey: 'u1:ws1',
        chatConversationId: 'chat-1',
        liveScopeKey: 'u1:ws1',
        liveConversationId: 'chat-1',
        liveCallId: null,
        completedTurns: [{ id: 'live-1', userText: 'Unowned call turn' }],
        userTranscript: 'Unowned call draft',
      })
    ).toBe(false);

    // null === null conversation IDs never match for a new conversation without a local token.
    expect(
      hasLiveTranscriptContent({
        scopeKey: 'u1:ws1',
        conversationId: null,
        chatScopeKey: 'u1:ws1',
        chatConversationId: null,
        liveScopeKey: 'u1:ws1',
        liveConversationId: null,
        historyMessages: [{ id: 'm4', role: 'user', text: 'Unowned new chat' }],
        userTranscript: 'Unowned new draft',
      })
    ).toBe(false);

    // Explicit null item-level owner is rejected even when store-level owners match.
    expect(
      mergeLiveTranscriptEntries({
        scopeKey: 'u1:ws1',
        conversationId: 'draft-token-1',
        callId: 'call-1',
        chatScopeKey: 'u1:ws1',
        chatConversationId: 'draft-token-1',
        liveScopeKey: 'u1:ws1',
        liveConversationId: 'draft-token-1',
        liveCallId: 'call-1',
        historyMessages: [
          { id: 'm5', role: 'user', text: 'Null scope item', scopeKey: null },
          { id: 'm6', role: 'user', text: 'Valid local token item' },
        ],
        completedTurns: [
          { id: 'live-2', userText: 'Null call turn', callId: null },
        ],
      }).map((entry) => entry.text)
    ).toEqual(['Valid local token item']);
  });

  it('extracts only verified public HTTPS links and rejects http, loopback, private IP, and local network hosts', () => {
    const text = [
      'Check https://docs.tuturuuu.com/guide.',
      'Unsafe http://docs.tuturuuu.com/insecure',
      'Loopback https://127.0.0.1/admin',
      'Private https://192.168.1.5/router',
      'RFC1918 https://10.0.0.2/internal',
      'LinkLocal https://169.254.169.254/latest/meta-data',
      'IPv6Loop https://[::1]/secret',
      'LocalHost https://localhost/app',
      'MDNS https://printer.local/status',
      'Internal https://service.internal/api',
    ].join(' ');

    const links = extractSafeLinksFromPlainText(text);
    expect(links).toEqual([
      {
        href: 'https://docs.tuturuuu.com/guide',
        host: 'docs.tuturuuu.com',
      },
    ]);

    expect(
      extractSafeLinkFromToolOutput({ url: 'https://127.0.0.1:8443/local' })
    ).toBeNull();
    expect(
      extractSafeLinkFromToolOutput({ url: 'https://tuturuuu.com/docs' })
    ).toEqual({
      href: 'https://tuturuuu.com/docs',
      host: 'tuturuuu.com',
    });
  });

  it('bounds plain tool summaries and resolves bounded localized stage card summaries without raw error text', () => {
    const m = getMessages('en');

    expect(
      formatPlainToolSummary({ raw: '<script>alert(1)</script>' })
    ).toContain('<script>alert(1)</script>');

    expect(
      resolveStageCardSummary(
        {
          status: 'error',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
          error: 'Socket closed with private stack trace',
        },
        'en'
      )
    ).toBe(m.assistantLiveDescriptionError);

    expect(
      resolveStageCardSummary(
        {
          status: 'disconnected',
          hasEnded: true,
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
        },
        'en'
      )
    ).toBe(m.assistantLiveCallEnded);

    expect(
      resolveStageCardSummary(
        {
          status: 'disconnected',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
        },
        'en',
        { offline: true }
      )
    ).toBe(m.assistantLiveFailureOffline);

    expect(
      resolveStageCardSummary(
        {
          status: 'connected',
          isMicrophoneActive: true,
          isCameraActive: false,
          isScreenSharing: false,
          isAssistantSpeaking: true,
        },
        'en'
      )
    ).toBe(m.assistantLiveStageAssistantSpeaking);

    expect(
      resolveStageCardSummary(
        {
          status: 'reconnecting',
          isMicrophoneActive: false,
          isCameraActive: false,
          isScreenSharing: false,
          goAwayTimeLeft: '30s',
        },
        'en'
      )
    ).toContain('30s');
  });
});
