import {
  buildAiDraftRequest,
  buildMailMoveDestinations,
  canPreviewMailAttachment,
  formatAttachmentSize,
  isAttachmentOversize,
  isInlineTextTooLarge,
  isThumbnailEligible,
  MAIL_MAX_ATTACHMENT_BYTES,
  MAIL_MAX_INLINE_TEXT_BYTES,
  MAIL_MAX_THUMBNAIL_BYTES,
  mailAttachmentMimeType,
  resolveAiDraftMode,
  resolveAttachmentState,
  resolveLabelHue,
} from './organizeHelpers';

describe('organizeHelpers', () => {
  it('parses attachment MIME types and preview/size limits matching Flutter', () => {
    expect(mailAttachmentMimeType('IMAGE/JPEG; name="photo.jpg"')).toBe(
      'image/jpeg'
    );
    expect(
      canPreviewMailAttachment({
        contentType: 'image/webp; charset=binary',
        fileName: 'pic.webp',
      })
    ).toBe(true);
    expect(
      canPreviewMailAttachment({
        contentType: 'application/octet-stream',
        fileName: 'notes.TXT',
      })
    ).toBe(true);
    expect(
      canPreviewMailAttachment({
        contentType: 'application/pdf',
        fileName: 'invoice.pdf',
      })
    ).toBe(false);

    expect(isAttachmentOversize(MAIL_MAX_ATTACHMENT_BYTES)).toBe(false);
    expect(isAttachmentOversize(MAIL_MAX_ATTACHMENT_BYTES + 1)).toBe(true);
    expect(isInlineTextTooLarge(MAIL_MAX_INLINE_TEXT_BYTES)).toBe(false);
    expect(isInlineTextTooLarge(MAIL_MAX_INLINE_TEXT_BYTES + 1)).toBe(true);

    expect(
      isThumbnailEligible({
        contentType: 'image/png',
        sizeBytes: MAIL_MAX_THUMBNAIL_BYTES,
      })
    ).toBe(true);
    expect(
      isThumbnailEligible({
        contentType: 'image/png',
        sizeBytes: MAIL_MAX_THUMBNAIL_BYTES + 1,
      })
    ).toBe(false);
    expect(
      isThumbnailEligible({ contentType: 'image/png', sizeBytes: null })
    ).toBe(false);
  });

  it('formats attachment sizes and resolves offline/oversize states', () => {
    expect(formatAttachmentSize(0, 'en')).toBe('');
    expect(formatAttachmentSize(128 * 1024, 'en')).toBe('128 KB');
    expect(formatAttachmentSize(2.5 * 1024 * 1024, 'en')).toBe('2.5 MB');
    expect(formatAttachmentSize(2.5 * 1024 * 1024, 'vi')).toContain('MB');

    expect(
      resolveAttachmentState({ state: 'ready', sizeBytes: 1024 }, true)
    ).toBe('offline-unavailable');
    expect(
      resolveAttachmentState({ state: 'cached', sizeBytes: 1024 }, true)
    ).toBe('cached');
    expect(
      resolveAttachmentState(
        { state: 'ready', sizeBytes: MAIL_MAX_ATTACHMENT_BYTES + 10 },
        false
      )
    ).toBe('ready');
    expect(
      resolveAttachmentState(
        { state: 'ready', sizeBytes: MAIL_MAX_ATTACHMENT_BYTES + 10 },
        false,
        { isUpload: true }
      )
    ).toBe('oversize');
  });

  it('builds move destinations excluding source folder and non-custom folders', () => {
    const folders = [
      { id: 'sys-1', name: 'Inbox', kind: 'system' as const },
      { id: 'f-1', name: 'Receipts', kind: 'custom' as const },
      { id: 'f-2', name: '   ', kind: 'custom' as const },
      { id: 'f-3', name: 'Projects', kind: 'custom' as const },
    ];

    expect(buildMailMoveDestinations('inbox', folders)).toEqual([
      { action: 'archive', folderId: null, name: null, systemKey: 'archive' },
      { action: 'trash', folderId: null, name: null, systemKey: 'trash' },
      {
        action: 'move_to_folder',
        folderId: 'f-1',
        name: 'Receipts',
        systemKey: null,
      },
      {
        action: 'move_to_folder',
        folderId: 'f-3',
        name: 'Projects',
        systemKey: null,
      },
    ]);

    expect(buildMailMoveDestinations('folder:f-1', folders)).toEqual([
      { action: 'restore', folderId: null, name: null, systemKey: 'inbox' },
      { action: 'archive', folderId: null, name: null, systemKey: 'archive' },
      { action: 'trash', folderId: null, name: null, systemKey: 'trash' },
      {
        action: 'move_to_folder',
        folderId: 'f-3',
        name: 'Projects',
        systemKey: null,
      },
    ]);
  });

  it('resolves label colors strictly to Sorbet hues and builds AI draft requests', () => {
    expect(resolveLabelHue('green')).toBe('green');
    expect(resolveLabelHue('#22C55E')).toBe('green');
    expect(resolveLabelHue('#EF4444')).toBe('red');
    expect(resolveLabelHue('amber')).toBe('gray');
    expect(resolveLabelHue(null)).toBe('gray');

    expect(resolveAiDraftMode('')).toBe('draft');
    expect(resolveAiDraftMode('Existing body')).toBe('rewrite');
    expect(resolveAiDraftMode('', 'Selected line')).toBe('rewrite');

    const passageReq = buildAiDraftRequest({
      instructions: 'Make this shorter',
      currentSubject: 'Status',
      currentBody: 'Hello world. This sentence is long.',
      selectedPassage: 'This sentence is long.',
      recipients: ['alex@tuturuuu.com', 'not-an-email', 'ALEX@tuturuuu.com'],
      threadId: 't-7',
    });
    expect(passageReq.mode).toBe('rewrite');
    expect('selectionOnly' in passageReq).toBe(false);
    expect(passageReq.recipients).toEqual(['alex@tuturuuu.com']);
    expect(passageReq.bodyText).toBe('This sentence is long.');
    expect(passageReq.instructions).toContain(
      'Rewrite only the selected passage'
    );
    expect(passageReq.threadId).toBe('t-7');
  });
});
