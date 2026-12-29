import {
  MAX_ASSISTANT_ATTACHMENT_BYTES,
  assistantAttachmentFailureMessage,
  assistantMimeTypeFromExtension,
  formatAttachmentSize,
  inspectAssistantAttachment,
  validateAttachmentsBeforeSend,
} from './assistantAttachments';
import type { AssistantChatAttachment } from './chatTypes';

describe('assistantAttachments', () => {
  it('maps extensions including m4a to expected MIME types', () => {
    expect(assistantMimeTypeFromExtension('m4a')).toBe('audio/mp4');
    expect(assistantMimeTypeFromExtension('.PDF')).toBe('application/pdf');
    expect(assistantMimeTypeFromExtension('png')).toBe('image/png');
    expect(assistantMimeTypeFromExtension('unknownext')).toBe(
      'application/octet-stream'
    );
  });

  it('formats byte sizes cleanly', () => {
    expect(formatAttachmentSize(0)).toBe('0 B');
    expect(formatAttachmentSize(512)).toBe('512 B');
    expect(formatAttachmentSize(2048)).toBe('2.0 KB');
    expect(formatAttachmentSize(15 * 1024)).toBe('15 KB');
    expect(formatAttachmentSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });

  it('never trusts sender MIME alone when extension or detected bytes disagree or are unsafe', () => {
    const htmlAsPng: AssistantChatAttachment = {
      id: 'att-html',
      name: 'invoice.html',
      size: 4096,
      type: 'image/png',
      previewUrl: 'https://cdn.tuturuuu.com/invoice.html',
      uploadState: 'uploaded',
    };
    const inspectedHtml = inspectAssistantAttachment(htmlAsPng, 'en');
    expect(inspectedHtml.unsafeType).toBe(true);
    expect(inspectedHtml.typeMismatch).toBe(true);
    expect(inspectedHtml.effectiveType).toBe('application/octet-stream');
    expect(inspectedHtml.canPreviewMedia).toBe(false);
    expect(inspectedHtml.safeDocumentLink).toBeNull();
    expect(inspectedHtml.sizeLabel).toBe('4.0 KB');

    const svgAsPng: AssistantChatAttachment = {
      id: 'att-svg',
      name: 'diagram.svg',
      size: 1200,
      type: 'image/png',
      localPath: '/tmp/diagram.svg',
      uploadState: 'uploaded',
    };
    const inspectedSvg = inspectAssistantAttachment(svgAsPng, 'en');
    expect(inspectedSvg.unsafeType).toBe(true);
    expect(inspectedSvg.canPreviewMedia).toBe(false);

    const exeAsPdf: AssistantChatAttachment = {
      id: 'att-exe',
      name: 'report.exe',
      size: 20_000,
      type: 'application/pdf',
      signedUrl: 'https://cdn.tuturuuu.com/report.exe',
      uploadState: 'uploaded',
    };
    const inspectedExe = inspectAssistantAttachment(exeAsPdf, 'en');
    expect(inspectedExe.unsafeType).toBe(true);
    expect(inspectedExe.safeDocumentLink).toBeNull();

    const detectedMismatch: AssistantChatAttachment = {
      id: 'att-sniff',
      name: 'photo.png',
      size: 900,
      type: 'image/png',
      detectedType: 'text/html',
      localPath: '/tmp/photo.png',
      uploadState: 'uploaded',
    };
    const inspectedSniff = inspectAssistantAttachment(detectedMismatch, 'en');
    expect(inspectedSniff.unsafeType).toBe(true);
    expect(inspectedSniff.typeMismatch).toBe(true);
    expect(inspectedSniff.canPreviewMedia).toBe(false);

    const extensionlessMedia: AssistantChatAttachment = {
      id: 'att-noext',
      name: 'mystery',
      size: 1024,
      type: 'image/png',
      localPath: '/tmp/mystery',
      uploadState: 'uploaded',
    };
    const inspectedNoExt = inspectAssistantAttachment(extensionlessMedia, 'en');
    expect(inspectedNoExt.typeMismatch).toBe(true);
    expect(inspectedNoExt.canPreviewMedia).toBe(false);
  });

  it('sanitizes image_picker names only for verified safe media and validates document URLs', () => {
    const pickerPhoto: AssistantChatAttachment = {
      id: 'att-photo',
      name: 'image_picker_71BE6BAA-17C0-440A-89D9-123456789ABC.png',
      size: 2048,
      type: 'image/png',
      localPath: '/tmp/photo.png',
      uploadState: 'uploaded',
    };
    const inspectedPhoto = inspectAssistantAttachment(pickerPhoto, 'en');
    expect(inspectedPhoto.displayName).toBe('Photo');
    expect(inspectedPhoto.category).toBe('image');
    expect(inspectedPhoto.canPreviewMedia).toBe(true);
    expect(inspectedPhoto.typeMismatch).toBe(false);

    const safeDoc: AssistantChatAttachment = {
      id: 'att-doc',
      name: 'notes.pdf',
      size: 10_240,
      type: 'application/pdf',
      signedUrl: 'https://files.tuturuuu.com/notes.pdf',
      uploadState: 'uploaded',
    };
    const inspectedDoc = inspectAssistantAttachment(safeDoc, 'en');
    expect(inspectedDoc.safeDocumentLink).toEqual({
      href: 'https://files.tuturuuu.com/notes.pdf',
      host: 'files.tuturuuu.com',
    });

    for (const badUrl of [
      'http://files.tuturuuu.com/notes.pdf',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://127.0.0.1/notes.pdf',
      'https://192.168.1.5/notes.pdf',
      'https://[::1]/notes.pdf',
      'https://nas.local/notes.pdf',
    ]) {
      const badDoc = inspectAssistantAttachment(
        { ...safeDoc, signedUrl: badUrl },
        'en'
      );
      expect(badDoc.safeDocumentLink).toBeNull();
    }
  });

  it('flags oversized files and blocks sending while uploading or failed', () => {
    const huge: AssistantChatAttachment = {
      id: 'att-huge',
      name: 'archive.zip',
      size: MAX_ASSISTANT_ATTACHMENT_BYTES + 1,
      type: 'application/zip',
      uploadState: 'error',
      failure: 'tooLarge',
    };
    const inspectedHuge = inspectAssistantAttachment(huge, 'en');
    expect(inspectedHuge.isTooLarge).toBe(true);
    expect(inspectedHuge.retryable).toBe(false);
    expect(assistantAttachmentFailureMessage('tooLarge', 'en')).toContain(
      '32 MB'
    );

    const uploadingCheck = validateAttachmentsBeforeSend(
      [{ ...huge, uploadState: 'uploading', failure: null }],
      'en'
    );
    expect(uploadingCheck.ok).toBe(false);

    const singleFailCheck = validateAttachmentsBeforeSend([huge], 'en');
    expect(singleFailCheck.ok).toBe(false);
    if (!singleFailCheck.ok) {
      expect(singleFailCheck.message).toContain('archive.zip');
    }

    const multiFailCheck = validateAttachmentsBeforeSend(
      [huge, { ...huge, id: 'att-2', name: 'second.zip', failure: 'network' }],
      'en'
    );
    expect(multiFailCheck.ok).toBe(false);
    if (!multiFailCheck.ok) {
      expect(multiFailCheck.message).toContain('2');
    }

    const readyCheck = validateAttachmentsBeforeSend(
      [{ ...huge, size: 100, uploadState: 'uploaded', failure: null }],
      'en'
    );
    expect(readyCheck).toEqual({ ok: true });
  });
});
