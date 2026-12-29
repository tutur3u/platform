import {
  buildBulkStepPayload,
  chunkBulkIds,
  computeAttachmentAspectRatio,
  computeAttachmentGridColumns,
  computeInitialLabelStates,
  computeLabelDiffChanges,
  executeBulkInChunks,
  filterEditableCustomLabels,
  filterVisibleCustomFolders,
  filterVisibleLabels,
  filterVisibleMailboxes,
  filterVisibleSystemFolders,
  formatTomorrowDateInZone,
  intersectLoadedIds,
  isDangerousPreviewType,
  isDeclaredSafeImage,
  isSafeLocalImageUri,
  isSafeThumbnailEligible,
  MAIL_BULK_MAX_CHUNK_SIZE,
  nextLabelTriState,
  parseCustomSnoozeDate,
  resolveMailSidebarMode,
  resolveSafeImagePreview,
  sanitizeMailError,
  selectLoadedByPreset,
  sniffSafeImageMimeFromBytes,
} from './restHelpers';
import type { MailLabelRecord } from './organizeTypes';
import type { MailSelectableItem, MailSidebarMailbox } from './restTypes';

const asciiBytes = (value: string): Uint8Array =>
  Uint8Array.from(value, (ch) => ch.charCodeAt(0));

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const GIF89_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);
const SVG_BYTES = asciiBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const HTML_BYTES = asciiBytes('<!DOCTYPE html><html></html>');
const XML_BYTES = asciiBytes('<?xml version="1.0"?><doc/>');

// Base64 of PNG_BYTES: iVBORw0KGgo=
const PNG_BASE64 = 'iVBORw0KGgo=';
// Base64 of "<svg></svg>": PHN2Zz48L3N2Zz4=
const SVG_BASE64 = 'PHN2Zz48L3N2Zz4=';

describe('restAttachmentHelpers', () => {
  it('sniffs only PNG, JPEG, WebP, and GIF magic bytes and rejects HTML, SVG, XML, and others', () => {
    expect(sniffSafeImageMimeFromBytes(PNG_BYTES)).toBe('image/png');
    expect(sniffSafeImageMimeFromBytes(JPEG_BYTES)).toBe('image/jpeg');
    expect(sniffSafeImageMimeFromBytes(GIF89_BYTES)).toBe('image/gif');
    expect(sniffSafeImageMimeFromBytes(WEBP_BYTES)).toBe('image/webp');
    expect(sniffSafeImageMimeFromBytes(SVG_BYTES)).toBeNull();
    expect(sniffSafeImageMimeFromBytes(HTML_BYTES)).toBeNull();
    expect(sniffSafeImageMimeFromBytes(XML_BYTES)).toBeNull();
    expect(
      sniffSafeImageMimeFromBytes(new Uint8Array([0x42, 0x4d, 0x00, 0x00]))
    ).toBeNull();
  });

  it('rejects HTML, SVG, XHTML, and XML in any case by MIME or extension', () => {
    expect(isDangerousPreviewType('TEXT/HTML', 'note.txt')).toBe(true);
    expect(isDangerousPreviewType('Image/SVG+XML', 'icon.png')).toBe(true);
    expect(isDangerousPreviewType('application/XHTML+xml', 'doc')).toBe(true);
    expect(isDangerousPreviewType('Application/XML', 'feed')).toBe(true);
    expect(isDangerousPreviewType('image/png', 'FAKE.SVG')).toBe(true);
    expect(isDangerousPreviewType('image/jpeg', 'page.HTML')).toBe(true);
    expect(isDangerousPreviewType('image/webp', 'page.Xhtml')).toBe(true);
    expect(isDangerousPreviewType('image/gif', 'data.XML')).toBe(true);

    expect(
      isDeclaredSafeImage({ contentType: 'image/png', fileName: 'photo.png' })
    ).toBe(true);
    expect(
      isDeclaredSafeImage({ contentType: 'image/bmp', fileName: 'photo.bmp' })
    ).toBe(false);
    expect(
      isDeclaredSafeImage({ contentType: 'image/avif', fileName: 'photo.avif' })
    ).toBe(false);
    expect(
      isDeclaredSafeImage({ contentType: 'text/plain', fileName: 'readme.txt' })
    ).toBe(false);
    expect(
      isDeclaredSafeImage({ contentType: 'image/png', fileName: 'tricky.svg' })
    ).toBe(false);
  });

  it('never trusts sender contentType alone and rejects tokenized or remote URIs', () => {
    const pngFile = {
      contentType: 'image/png',
      fileName: 'photo.png',
      sizeBytes: 2048,
    };

    // Missing bytes/base64/detectedMimeType -> rejected even though sender declared image/png.
    expect(
      resolveSafeImagePreview(pngFile, { localUri: 'file:///cache/photo.png' })
    ).toEqual({
      kind: 'fallback',
      reason: 'unverified-type',
      declaredMime: 'image/png',
    });

    // Spoofed SVG bytes inside declared image/png -> rejected.
    expect(
      resolveSafeImagePreview(pngFile, {
        bytes: SVG_BYTES,
        localUri: 'file:///cache/photo.png',
      })
    ).toEqual({
      kind: 'fallback',
      reason: 'unverified-type',
      declaredMime: 'image/png',
    });

    // Spoofed SVG base64 inside declared image/png -> rejected.
    expect(resolveSafeImagePreview(pngFile, { base64: SVG_BASE64 })).toEqual({
      kind: 'fallback',
      reason: 'unverified-type',
      declaredMime: 'image/png',
    });

    // Remote URL with token -> rejected even with valid PNG bytes.
    expect(
      resolveSafeImagePreview(pngFile, {
        bytes: PNG_BYTES,
        localUri: 'https://mail.example/att/1?token=secret',
      })
    ).toEqual({
      kind: 'fallback',
      reason: 'unsafe-uri',
      declaredMime: 'image/png',
    });

    // Valid local file URI + verified PNG bytes -> allowed.
    expect(
      resolveSafeImagePreview(pngFile, {
        bytes: PNG_BYTES,
        localUri: 'file:///cache/photo.png',
      })
    ).toEqual({
      kind: 'image',
      mime: 'image/png',
      uri: 'file:///cache/photo.png',
    });

    // Valid PNG base64 -> produces safe data URI.
    expect(resolveSafeImagePreview(pngFile, { base64: PNG_BASE64 })).toEqual({
      kind: 'image',
      mime: 'image/png',
      uri: `data:image/png;base64,${PNG_BASE64}`,
    });

    expect(isSafeLocalImageUri('https://example.com/a.png')).toBe(false);
    expect(isSafeLocalImageUri('file:///cache/a.png?token=123')).toBe(false);
    expect(isSafeLocalImageUri('data:image/svg+xml;base64,PHN2Zz4=')).toBe(
      false
    );
    expect(isSafeLocalImageUri('file:///cache/a.png')).toBe(true);
  });

  it('sanitizes errors containing URLs or tokens and computes Flutter thumbnail/grid metrics', () => {
    expect(
      sanitizeMailError(
        new Error('GET https://api.example/att?token=abc failed'),
        'Could not complete the action.'
      )
    ).toBe('Could not complete the action.');
    expect(
      sanitizeMailError('Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig', 'Fallback')
    ).toBe('Fallback');
    expect(sanitizeMailError(new Error('Disk full'), 'Fallback')).toBe(
      'Disk full'
    );

    expect(computeAttachmentAspectRatio({ width: 640, height: 480 })).toBe(
      4 / 3
    );
    expect(
      computeAttachmentAspectRatio({
        contentType: 'image/png; width="800"; height=400',
      })
    ).toBe(2);
    expect(computeAttachmentAspectRatio({ width: 0, height: 400 })).toBe(3 / 2);
    expect(computeAttachmentGridColumns(360)).toBe(1);
    expect(computeAttachmentGridColumns(420)).toBe(2);
    expect(computeAttachmentGridColumns(700)).toBe(3);

    expect(
      isSafeThumbnailEligible({
        contentType: 'image/jpeg',
        fileName: 'cat.jpg',
        sizeBytes: 5 * 1024 * 1024,
      })
    ).toBe(false);
    expect(
      isSafeThumbnailEligible({
        contentType: 'image/jpeg',
        fileName: 'cat.jpg',
        sizeBytes: null,
      })
    ).toBe(false);
    expect(
      isSafeThumbnailEligible({
        contentType: 'image/jpeg',
        fileName: 'cat.jpg',
        sizeBytes: 2 * 1024 * 1024,
      })
    ).toBe(true);
  });
});

describe('restBulkHelpers', () => {
  it('resolves sidebar modes and filters only visible mailboxes, folders, and labels', () => {
    expect(resolveMailSidebarMode(1000)).toBe('expanded');
    expect(resolveMailSidebarMode(800)).toBe('rail');
    expect(resolveMailSidebarMode(720)).toBe('hidden');

    const mailboxes: MailSidebarMailbox[] = [
      {
        id: 'box-1',
        address: 'visible@tuturuuu.com',
        canView: true,
        visibleSystemFolders: ['inbox', 'sent', 'trash'],
      },
      { id: 'box-2', address: 'hidden@tuturuuu.com', canView: false },
    ];
    expect(filterVisibleMailboxes(mailboxes).map((b) => b.id)).toEqual([
      'box-1',
    ]);
    expect(filterVisibleSystemFolders(mailboxes[0])).toEqual([
      'inbox',
      'sent',
      'trash',
    ]);
    expect(filterVisibleSystemFolders(mailboxes[1])).toEqual([]);
    expect(
      filterVisibleCustomFolders([
        { id: 'f1', name: 'Receipts', kind: 'custom', canView: true },
        { id: 'f2', name: 'Secret', kind: 'custom', canView: false },
        { id: 'f3', name: 'Inbox', kind: 'system', canView: true },
      ]).map((f) => f.id)
    ).toEqual(['f1']);
    expect(
      filterVisibleLabels([
        { id: 'l1', name: 'Work', kind: 'custom', canView: true },
        { id: 'l2', name: 'Private', kind: 'custom', canView: false },
      ]).map((l) => l.id)
    ).toEqual(['l1']);
    expect(
      filterEditableCustomLabels([
        { id: 'l1', name: 'Work', kind: 'custom' },
        { id: 'l2', name: 'System', kind: 'system' },
      ]).map((l) => l.id)
    ).toEqual(['l1']);
  });

  it('computes tri-state labels and leaves untouched half states unchanged on diff', () => {
    const labels: MailLabelRecord[] = [
      { id: 'all', name: 'All', kind: 'custom' },
      { id: 'some', name: 'Some', kind: 'custom' },
      { id: 'none', name: 'None', kind: 'custom' },
    ];
    const initial = computeInitialLabelStates(labels, [
      { id: 't1', labelIds: ['all', 'some'] },
      { id: 't2', labelIds: ['all'] },
    ]);
    expect(initial).toEqual({
      all: 'checked',
      some: 'indeterminate',
      none: 'unchecked',
    });

    expect(nextLabelTriState('indeterminate', 'indeterminate')).toBe('checked');
    expect(nextLabelTriState('checked', 'indeterminate')).toBe('unchecked');
    expect(nextLabelTriState('unchecked', 'indeterminate')).toBe(
      'indeterminate'
    );

    // Leaving 'some' untouched emits zero change for 'some'.
    const changes = computeLabelDiffChanges(labels, initial, {
      ...initial,
      none: 'checked',
    });
    expect(changes).toEqual([{ action: 'add_label', labelId: 'none' }]);
  });

  it('restricts bulk selection to loaded items, chunks at 100, and tracks exact failures', async () => {
    const items: MailSelectableItem[] = [
      { id: 'a', unread: true, starred: false },
      { id: 'b', unread: false, starred: true },
      { id: 'c', unreadCount: 2, starred: true },
    ];
    expect(selectLoadedByPreset(items, 'all')).toEqual(['a', 'b', 'c']);
    expect(selectLoadedByPreset(items, 'unread')).toEqual(['a', 'c']);
    expect(selectLoadedByPreset(items, 'read')).toEqual(['b']);
    expect(selectLoadedByPreset(items, 'starred')).toEqual(['b', 'c']);
    expect(selectLoadedByPreset(items, 'unstarred')).toEqual(['a']);
    expect(intersectLoadedIds(['a', 'unloaded-1', 'b', 'a'], items)).toEqual([
      'a',
      'b',
    ]);

    const ids = Array.from({ length: 250 }, (_, i) => `t-${i + 1}`);
    const chunks = chunkBulkIds(ids);
    expect(chunks.map((c) => c.length)).toEqual([
      MAIL_BULK_MAX_CHUNK_SIZE,
      MAIL_BULK_MAX_CHUNK_SIZE,
      50,
    ]);

    const payload = buildBulkStepPayload({
      action: 'snooze',
      targetKind: 'threads',
      ids: ['t-1'],
      snoozedUntil: '2026-12-27T09:00:00.000Z',
    });
    expect(payload).toEqual({
      action: 'snooze',
      targetKind: 'threads',
      threadIds: ['t-1'],
      snoozedUntil: '2026-12-27T09:00:00.000Z',
    });

    const stepSizes: number[] = [];
    let call = 0;
    const summary = await executeBulkInChunks({
      ids,
      action: 'archive',
      targetKind: 'threads',
      executeStep: async (stepPayload) => {
        call += 1;
        stepSizes.push(stepPayload.threadIds?.length ?? 0);
        if (call === 2) {
          throw new Error('Temporary failure');
        }
      },
      isCurrent: () => true,
    });
    expect(stepSizes).toEqual([100, 100, 50]);
    expect(summary.total).toBe(250);
    expect(summary.succeededCount).toBe(150);
    expect(summary.failedIds).toHaveLength(100);
    expect(summary.failedIds[0]).toBe('t-101');
  });

  it('validates custom snooze dates strictly in the future and computes DST-safe tomorrow in timeZone', () => {
    const now = new Date('2026-12-26T10:00:00.000Z');
    expect(parseCustomSnoozeDate('2026-12-26', '09:59', now, 'UTC')).toBeNull();
    expect(parseCustomSnoozeDate('2026-02-30', '09:00', now, 'UTC')).toBeNull();
    expect(parseCustomSnoozeDate('2028-01-01', '09:00', now, 'UTC')).toBeNull();
    const valid = parseCustomSnoozeDate('2026-12-27', '09:00', now, 'UTC');
    expect(valid).not.toBeNull();
    expect(valid?.toISOString()).toBe('2026-12-27T09:00:00.000Z');

    // 25-hour DST fall-back day (2026-11-01 00:30 EDT in America/New_York): tomorrow is 2026-11-02
    expect(
      formatTomorrowDateInZone(
        new Date('2026-11-01T04:30:00.000Z'),
        'America/New_York'
      )
    ).toBe('2026-11-02');
  });
});
