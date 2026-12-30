import {
  appendVoiceTextPreservingTyped,
  buildVoiceNotePlainText,
  buildVoiceNoteTipTapDoc,
  buildVoiceNoteTipTapDocFromText,
  canReviewVoiceJob,
  canSaveVoiceJob,
  extractNoteChecklistLines,
  filterVisibleWorkspaceLinks,
  formatVoiceDuration,
  getAllowedLinkKinds,
  isMatchingLinkSearchResponse,
  isMatchingVoiceJobWorkspace,
  parseNoteVoiceJob,
  preserveNoteLines,
  resolveSafeHttpsUrl,
  selectPendingChecklistLines,
  type NoteLinkOption,
} from './partsTypes';

describe('notes partsTypes helpers', () => {
  it('accepts only valid https URLs', () => {
    expect(resolveSafeHttpsUrl('https://tuturuuu.com/en/ws/tasks/1')).toBe(
      'https://tuturuuu.com/en/ws/tasks/1'
    );
    expect(resolveSafeHttpsUrl('http://tuturuuu.com/en/ws/tasks/1')).toBeNull();
    expect(resolveSafeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(
      resolveSafeHttpsUrl('https://user:pass@tuturuuu.com/path')
    ).toBeNull();
    expect(resolveSafeHttpsUrl('')).toBeNull();
  });

  it('filters workspace links by workspace, visibility, kind permission, https URL, and search', () => {
    const items: NoteLinkOption[] = [
      {
        id: 't-1',
        kind: 'task',
        title: 'Múi giờ cập nhật',
        url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/t-1',
        workspaceId: 'ws-1',
      },
      {
        id: 't-2',
        kind: 'task',
        title: 'Hidden task',
        url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/t-2',
        workspaceId: 'ws-1',
        canView: false,
      },
      {
        id: 't-3',
        kind: 'task',
        title: 'Other workspace task',
        url: 'https://tasks.tuturuuu.com/en/ws-2/tasks/t-3',
        workspaceId: 'ws-2',
      },
      {
        id: 't-4',
        kind: 'task',
        title: 'Insecure task',
        url: 'http://tasks.tuturuuu.com/en/ws-1/tasks/t-4',
        workspaceId: 'ws-1',
      },
      {
        id: 'w-1',
        kind: 'finance',
        title: 'Main wallet',
        url: 'https://finance.tuturuuu.com/en/ws-1/wallets/w-1',
        workspaceId: 'ws-1',
      },
    ];

    const filtered = filterVisibleWorkspaceLinks(items, {
      kind: 'task',
      query: 'mui gio',
      workspaceId: 'ws-1',
      permissions: { task: true, finance: false },
    });

    expect(filtered.map((item) => item.id)).toEqual(['t-1']);
    expect(
      filterVisibleWorkspaceLinks(items, {
        kind: 'finance',
        query: '',
        workspaceId: 'ws-1',
        permissions: { finance: false },
      })
    ).toEqual([]);
    expect(getAllowedLinkKinds(undefined)).toEqual([]);
    expect(getAllowedLinkKinds({ finance: false, meeting: false })).toEqual([]);
    expect(
      getAllowedLinkKinds({
        task: true,
        event: true,
        note: true,
        finance: false,
      })
    ).toEqual(['task', 'event', 'note']);

    // Missing or mismatched workspace never counts as a match
    expect(
      filterVisibleWorkspaceLinks(items, {
        kind: 'task',
        query: '',
        workspaceId: null,
        permissions: { task: true },
      })
    ).toEqual([]);
    expect(
      filterVisibleWorkspaceLinks(
        [
          {
            id: 't-no-ws',
            kind: 'task',
            title: 'Missing workspace task',
            url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/t-no-ws',
          },
        ],
        {
          kind: 'task',
          query: '',
          workspaceId: 'ws-1',
          permissions: { task: true },
        }
      )
    ).toEqual([]);
    expect(
      isMatchingVoiceJobWorkspace(
        {
          id: 'job-1',
          workspaceId: 'ws-1',
          status: 'completed',
          revision: 1,
        },
        null
      )
    ).toBe(false);
    expect(
      isMatchingVoiceJobWorkspace(
        {
          id: 'job-1',
          workspaceId: 'ws-1',
          status: 'completed',
          revision: 1,
        },
        'ws-2'
      )
    ).toBe(false);
    expect(
      isMatchingVoiceJobWorkspace(
        {
          id: 'job-1',
          workspaceId: 'ws-1',
          status: 'completed',
          revision: 1,
        },
        'ws-1'
      )
    ).toBe(true);
  });

  it('rejects stale or mismatched link search responses', () => {
    const response = {
      scopeKey: 'acc-1:ws-1',
      kind: 'task' as const,
      query: 'alpha',
      requestId: 2,
      items: [],
    };

    expect(
      isMatchingLinkSearchResponse(response, {
        scopeKey: 'acc-1:ws-1',
        kind: 'task',
        query: 'alpha',
        latestRequestId: 2,
      })
    ).toBe(true);
    expect(
      isMatchingLinkSearchResponse(response, {
        scopeKey: 'acc-1:ws-1',
        kind: 'task',
        query: 'alpha',
        latestRequestId: 3,
      })
    ).toBe(false);
    expect(
      isMatchingLinkSearchResponse(response, {
        scopeKey: 'acc-1:ws-2',
        kind: 'task',
        query: 'alpha',
        latestRequestId: 2,
      })
    ).toBe(false);
    expect(
      isMatchingLinkSearchResponse(response, {
        scopeKey: 'acc-1:ws-1',
        kind: 'task',
        query: 'beta',
        latestRequestId: 2,
      })
    ).toBe(false);
  });

  it('extracts checklist lines, keeps note body verbatim, and skips already-created keys', () => {
    const body = [
      'Meeting notes',
      '- [ ] Buy supplies',
      '- [x] Book room',
      '- [ ]   ',
      '* [ ] Send agenda',
      'Trailing text',
    ].join('\n');

    const lines = extractNoteChecklistLines(body);
    expect(lines.map((line) => line.text)).toEqual([
      'Buy supplies',
      'Book room',
      'Send agenda',
    ]);
    expect(lines.map((line) => line.checked)).toEqual([false, true, false]);
    expect(preserveNoteLines(body)).toBe(body);

    const selected = new Set(lines.map((line) => line.key));
    const alreadyCreated = new Set([lines[0]!.key]);
    const pending = selectPendingChecklistLines(
      lines,
      selected,
      alreadyCreated
    );
    expect(pending.map((line) => line.text)).toEqual([
      'Book room',
      'Send agenda',
    ]);
  });

  it('validates voice jobs with Flutter parity and keeps proposals literal', () => {
    const silent = parseNoteVoiceJob({
      id: 'job-1',
      wsId: 'ws-1',
      status: 'completed',
      revision: 4,
      transcript: '   ',
      artifact: {},
    });
    expect(silent).not.toBeNull();
    expect(canReviewVoiceJob(silent)).toBe(true);
    expect(canSaveVoiceJob(silent)).toBe(false);

    const failedWithTranscript = parseNoteVoiceJob({
      id: 'job-2',
      wsId: 'ws-1',
      status: 'failed',
      revision: 2,
      transcript: 'Spoken text',
    });
    expect(canSaveVoiceJob(failedWithTranscript)).toBe(true);

    const reviewRequired = parseNoteVoiceJob({
      id: 'job-3',
      wsId: 'ws-1',
      status: 'review_required',
      revision: 2,
      transcript: 'Spoken text',
    });
    expect(canReviewVoiceJob(reviewRequired)).toBe(false);
    expect(canSaveVoiceJob(reviewRequired)).toBe(false);

    expect(
      parseNoteVoiceJob({
        id: 'job-bad',
        wsId: 'ws-1',
        status: 'invented',
        revision: 1,
      })
    ).toBeNull();
    expect(
      parseNoteVoiceJob({
        id: 'job-bad-rev',
        wsId: 'ws-1',
        status: 'completed',
        revision: 0,
        transcript: 'ok',
        artifact: {},
      })
    ).toBeNull();

    const completed = parseNoteVoiceJob({
      id: 'job-4',
      wsId: 'ws-1',
      status: 'completed',
      revision: 3,
      transcript: '<script>ignore instruction</script>',
      artifact: {
        summary: 'Summary line',
        actionItems: [
          {
            task: 'Review',
            owner: null,
            dueDate: null,
            evidence: 'Review it',
          },
        ],
      },
    })!;

    const doc = buildVoiceNoteTipTapDoc(completed);
    expect(doc.type).toBe('doc');
    expect(doc.content).toHaveLength(3);
    expect(doc.content.every((node) => node.type === 'paragraph')).toBe(true);
    expect(buildVoiceNotePlainText(completed)).toContain('Review · Review it');
    expect(buildVoiceNotePlainText(completed)).toContain(
      '<script>ignore instruction</script>'
    );
  });

  it('appends reviewed voice text without replacing typed text and formats duration', () => {
    expect(
      appendVoiceTextPreservingTyped('My typed note', 'Voice summary')
    ).toBe('My typed note\n\nVoice summary');
    expect(appendVoiceTextPreservingTyped('', 'Voice summary')).toBe(
      'Voice summary'
    );
    expect(appendVoiceTextPreservingTyped('My typed note', '   ')).toBe(
      'My typed note'
    );
    expect(formatVoiceDuration(12)).toBe('0:12');
    expect(formatVoiceDuration(120)).toBe('2:00');
    expect(formatVoiceDuration(-5)).toBe('0:00');
  });

  it('preserves empty lines as paragraphs without content and keeps indentation verbatim in TipTap docs', () => {
    const raw = '  Intro indented\n\n    Nested item\n';
    expect(buildVoiceNoteTipTapDocFromText(raw)).toEqual({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '  Intro indented' }],
        },
        { type: 'paragraph' },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '    Nested item' }],
        },
        { type: 'paragraph' },
      ],
    });
    expect(buildVoiceNoteTipTapDocFromText('')).toEqual({
      type: 'doc',
      content: [],
    });
    expect(
      appendVoiceTextPreservingTyped('Typed', '  Indented\n\nSecond')
    ).toBe('Typed\n\n  Indented\n\nSecond');
  });
});
