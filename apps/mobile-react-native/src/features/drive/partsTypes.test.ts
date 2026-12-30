import {
  classifyDrivePreview,
  formatSafeHttpsOriginLabel,
  isMatchingDriveExportLinks,
  isMatchingDrivePreview,
  resolveExportLinkDurationSpec,
  resolveSafeHttpsUrl,
  sanitizeDriveErrorText,
} from './partsTypes';

describe('drive parts helpers', () => {
  it('accepts only checked HTTPS URLs and extracts origin without paths or tokens', () => {
    expect(
      resolveSafeHttpsUrl('https://tuturuuu.com/api/v1/storage/export/t/a.png')
    ).toBe('https://tuturuuu.com/api/v1/storage/export/t/a.png');
    expect(
      formatSafeHttpsOriginLabel(
        'https://tuturuuu.com/api/v1/storage/export/secret-token/a.png'
      )
    ).toBe('tuturuuu.com');

    expect(resolveSafeHttpsUrl('http://tuturuuu.com/a.png')).toBeNull();
    expect(resolveSafeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(resolveSafeHttpsUrl('data:text/html,<h1>x</h1>')).toBeNull();
    expect(resolveSafeHttpsUrl('file:///etc/passwd')).toBeNull();
    expect(resolveSafeHttpsUrl('https://user:pass@tuturuuu.com/a')).toBeNull();
    expect(resolveSafeHttpsUrl('/relative/path')).toBeNull();
    expect(formatSafeHttpsOriginLabel('http://tuturuuu.com/a')).toBeNull();
  });

  it('sanitizes error messages containing URLs or bearer tokens', () => {
    expect(
      sanitizeDriveErrorText(
        'Cannot open https://cdn.example.invalid/a?token=abc',
        'Something went wrong'
      )
    ).toBe('Something went wrong');
    expect(
      sanitizeDriveErrorText(
        'Expired /storage/export/tok/file.pdf',
        'Something went wrong'
      )
    ).toBe('Something went wrong');
    expect(
      sanitizeDriveErrorText('Folder is too large.', 'Something went wrong')
    ).toBe('Folder is too large.');
  });

  it('allows inline preview only from sniffed bytes and always refuses web/SVG endings in name or path', () => {
    expect(
      classifyDrivePreview(
        {
          name: 'index.html',
          path: 'site/index.html',
          contentType: 'text/html; charset=utf-8',
        },
        'png'
      ).kind
    ).toBe('blocked-web-document');

    expect(
      classifyDrivePreview(
        {
          name: 'photo.png',
          path: 'site/index.html',
          contentType: 'image/png',
        },
        'png'
      ).kind
    ).toBe('blocked-web-document');

    expect(
      classifyDrivePreview(
        {
          name: 'logo.svg',
          path: 'assets/logo.png',
          contentType: 'image/png',
        },
        'png'
      ).kind
    ).toBe('blocked-web-document');

    expect(
      classifyDrivePreview(
        {
          name: 'photo.png',
          path: 'assets/photo.png',
          contentType: 'image/svg+xml',
        },
        'png'
      ).kind
    ).toBe('blocked-web-document');

    // Name, extension, and server MIME alone never allow inline rendering.
    expect(
      classifyDrivePreview(
        {
          name: 'photo.png',
          path: 'assets/photo.png',
          contentType: 'image/png',
        },
        'unknown'
      )
    ).toEqual({
      kind: 'unsupported',
      typeLabel: 'image/png',
      extension: 'png',
    });

    expect(
      classifyDrivePreview(
        {
          name: 'photo.png',
          path: 'assets/photo.png',
          contentType: 'application/octet-stream',
        },
        'png'
      )
    ).toEqual({
      kind: 'image',
      typeLabel: 'image/png',
      extension: 'png',
    });

    expect(
      classifyDrivePreview(
        {
          name: 'doc.pdf',
          path: 'docs/doc.pdf',
          contentType: 'application/pdf',
        },
        'pdf'
      )
    ).toEqual({
      kind: 'pdf',
      typeLabel: 'application/pdf',
      extension: 'pdf',
    });
  });

  it('matches preview and export payloads strictly by scopeKey and normalized path', () => {
    expect(
      isMatchingDrivePreview(
        {
          scopeKey: 'acct-1:ws-1',
          filePath: '/Docs/a.pdf/',
          signedUrl: 'https://example.invalid/a.pdf',
          sniffedType: 'pdf',
        },
        'acct-1:ws-1',
        'Docs/a.pdf'
      )
    ).toBe(true);

    expect(
      isMatchingDrivePreview(
        {
          scopeKey: 'acct-1:ws-1',
          filePath: 'Docs/a.pdf',
          signedUrl: 'https://example.invalid/a.pdf',
          sniffedType: 'pdf',
        },
        'acct-1:ws-2',
        'Docs/a.pdf'
      )
    ).toBe(false);

    expect(
      isMatchingDriveExportLinks(
        {
          scopeKey: 'acct-1:ws-1',
          folderPath: 'Exports/Q4',
          files: [],
        },
        'acct-1:ws-1',
        'Exports/Q3'
      )
    ).toBe(false);
  });

  it('resolves export link duration only when the host passes a confirmed positive TTL', () => {
    expect(resolveExportLinkDurationSpec(null)).toBeNull();
    expect(resolveExportLinkDurationSpec(0)).toBeNull();
    expect(resolveExportLinkDurationSpec(-10)).toBeNull();
    expect(resolveExportLinkDurationSpec(7 * 24 * 60 * 60)).toEqual({
      unit: 'days',
      count: 7,
    });
    expect(resolveExportLinkDurationSpec(3600)).toEqual({
      unit: 'hours',
      count: 1,
    });
    expect(resolveExportLinkDurationSpec(900)).toEqual({
      unit: 'minutes',
      count: 15,
    });
  });
});
