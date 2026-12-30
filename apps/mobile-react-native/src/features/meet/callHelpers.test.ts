import {
  allowsMeetCollaborationNavigation,
  authorizeMeetCollaborationBridgeRequest,
  buildMeetCollaborationUrl,
  formatMeetCountdownClock,
  formatMeetLimitDuration,
  getNonAdmittedMessageKey,
  hasMeetRoomMiraMention,
  normalizeMeetWorkspaceTier,
  parseChatTextSegments,
  resolveMeetRoomTimerState,
  shouldShowMeetUpgradeHint,
} from './callHelpers';

describe('callHelpers', () => {
  it('maps each non-admitted admission state to its matching sentence key', () => {
    expect(getNonAdmittedMessageKey('waiting')).toBe('meetWaitingForHost');
    expect(getNonAdmittedMessageKey('declined')).toBe('meetAccessDenied');
    expect(getNonAdmittedMessageKey('removed')).toBe('meetRemovedFromCall');
    expect(getNonAdmittedMessageKey('ended')).toBe('meetCallEnded');
  });

  it('parses checked https and mailto chat links with host and leaves http, private hosts, and unsafe schemes as plain text', () => {
    const segments = parseChatTextSegments(
      'Notes: https://docs.example.test/r/1?tab=2. Contact mailto:team@example.test. Plain http://archive.example.test/a, https://127.0.0.1/local, https://192.168.1.5/r, javascript:alert(1), and https://user:pass@evil.example/x'
    );
    const links = segments.filter((s) => s.kind === 'link');
    expect(links).toEqual([
      {
        kind: 'link',
        text: 'https://docs.example.test/r/1?tab=2',
        href: 'https://docs.example.test/r/1?tab=2',
        host: 'docs.example.test',
        scheme: 'https',
      },
      {
        kind: 'link',
        text: 'mailto:team@example.test',
        href: 'mailto:team@example.test',
        host: 'example.test',
        scheme: 'mailto',
      },
    ]);

    expect(
      parseChatTextSegments('Try data:text/html,<script>alert(1)</script>')
    ).toEqual([
      {
        kind: 'text',
        text: 'Try data:text/html,<script>alert(1)</script>',
      },
    ]);
  });

  it('matches Flutter room Mira mentions with word boundaries', () => {
    expect(hasMeetRoomMiraMention('Hey @mira summarize this')).toBe(true);
    expect(hasMeetRoomMiraMention('(@TTR) check action items')).toBe(true);
    expect(hasMeetRoomMiraMention('@tuturuuu!')).toBe(true);
    expect(hasMeetRoomMiraMention('contact@mira.example')).toBe(false);
    expect(hasMeetRoomMiraMention('@miracle')).toBe(false);
  });

  it('resolves room countdown thresholds matching Flutter meet_time_format', () => {
    const fixedNow = Date.UTC(2026, 11, 26, 10, 0, 0);

    const unlimited = resolveMeetRoomTimerState({
      expiresAtIso: null,
      nowMs: fixedNow,
    });
    expect(unlimited.kind).toBe('unlimited');
    expect(unlimited.isTimerVisible).toBe(false);

    const at60m = resolveMeetRoomTimerState({
      expiresAtIso: new Date(fixedNow + 3600 * 1000).toISOString(),
      nowMs: fixedNow,
    });
    expect(at60m.kind).toBe('hidden');
    expect(at60m.isTimerVisible).toBe(false);

    const at5959 = resolveMeetRoomTimerState({
      expiresAtIso: new Date(fixedNow + 3599 * 1000).toISOString(),
      nowMs: fixedNow,
    });
    expect(at5959.kind).toBe('visible');
    expect(at5959.urgency).toBe('normal');
    expect(formatMeetCountdownClock(at5959.remainingSeconds ?? 0)).toBe(
      '59:59'
    );

    const warning = resolveMeetRoomTimerState({
      expiresAtIso: new Date(fixedNow + 300 * 1000).toISOString(),
      nowMs: fixedNow,
    });
    expect(warning.urgency).toBe('warning');

    const critical = resolveMeetRoomTimerState({
      expiresAtIso: new Date(fixedNow + 60 * 1000).toISOString(),
      nowMs: fixedNow,
    });
    expect(critical.urgency).toBe('critical');

    expect(formatMeetLimitDuration(7200)).toEqual({ unit: 'hours', value: 2 });
    expect(formatMeetLimitDuration(86400)).toEqual({ unit: 'days', value: 1 });
    expect(formatMeetLimitDuration(1800)).toEqual({
      unit: 'minutes',
      value: 30,
    });
    expect(formatMeetLimitDuration(null)).toBeNull();
    expect(normalizeMeetWorkspaceTier(' pro ')).toBe('PRO');
    expect(shouldShowMeetUpgradeHint('FREE')).toBe(true);
    expect(shouldShowMeetUpgradeHint('PRO')).toBe(false);
  });

  it('enforces HTTPS collaboration URL and bridge authorization policy', () => {
    const editorUrl = buildMeetCollaborationUrl(
      'https://meet.example.test',
      'en',
      'room-1',
      'abc123nonce'
    );
    expect(editorUrl).toBe(
      'https://meet.example.test/en/native-collaboration?meetingId=room-1#abc123nonce'
    );
    expect(
      buildMeetCollaborationUrl(
        'http://meet.example.test',
        'en',
        'room-1',
        'abc123nonce'
      )
    ).toBeNull();

    expect(
      allowsMeetCollaborationNavigation(
        editorUrl!,
        'https://meet.example.test/en/native-collaboration?meetingId=room-1',
        { isMainFrame: true }
      )
    ).toBe(true);
    expect(
      allowsMeetCollaborationNavigation(
        editorUrl!,
        'https://evil.example.test/en/native-collaboration?meetingId=room-1',
        { isMainFrame: true }
      )
    ).toBe(false);
    expect(
      allowsMeetCollaborationNavigation(editorUrl!, 'javascript:alert(1)', {
        isMainFrame: false,
      })
    ).toBe(false);
    expect(
      allowsMeetCollaborationNavigation(
        editorUrl!,
        'http://cdn.example.test/asset.js',
        { isMainFrame: false }
      )
    ).toBe(false);
    expect(
      allowsMeetCollaborationNavigation(
        editorUrl!,
        'https://cdn.example.test/asset.js',
        { isMainFrame: false }
      )
    ).toBe(true);

    expect(
      authorizeMeetCollaborationBridgeRequest({
        request: {
          nonce: 'abc123nonce',
          action: 'readRun',
          payload: { id: 'c2d0ff76-8196-4cce-a9ca-1c447df23b67' },
        },
        expectedNonce: 'abc123nonce',
        editorUrl: editorUrl!,
        currentUrl: editorUrl!,
        admission: 'admitted',
      })
    ).toEqual({
      ok: true,
      action: 'readRun',
      payload: { id: 'c2d0ff76-8196-4cce-a9ca-1c447df23b67' },
    });

    expect(
      authorizeMeetCollaborationBridgeRequest({
        request: { nonce: 'abc123nonce', action: 'document' },
        expectedNonce: 'abc123nonce',
        editorUrl: editorUrl!,
        currentUrl: editorUrl!,
        admission: 'waiting',
      }).ok
    ).toBe(false);

    expect(
      authorizeMeetCollaborationBridgeRequest({
        request: { nonce: 'abc123nonce', action: 'fetch' },
        expectedNonce: 'abc123nonce',
        editorUrl: editorUrl!,
        currentUrl: editorUrl!,
        admission: 'admitted',
      }).ok
    ).toBe(false);

    expect(
      authorizeMeetCollaborationBridgeRequest({
        request: {
          nonce: 'abc123nonce',
          action: 'readRun',
          payload: { id: 'NOT-A-UUID' },
        },
        expectedNonce: 'abc123nonce',
        editorUrl: editorUrl!,
        currentUrl: editorUrl!,
        admission: 'admitted',
      }).ok
    ).toBe(false);
  });
});
