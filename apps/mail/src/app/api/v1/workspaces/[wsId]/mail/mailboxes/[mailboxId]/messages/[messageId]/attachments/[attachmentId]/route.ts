import { type NextRequest, NextResponse } from 'next/server';
import { mailAttachmentPreviewType } from '@/lib/mail/attachment-preview';
import { getAuthorizedAttachment } from '@/lib/mail/repository';
import { withMailContext } from '@/lib/mail/route-utils';
import { streamMailStoredObject } from '@/lib/mail/storage';

type RouteParams = {
  attachmentId: string;
  mailboxId: string;
  messageId: string;
  wsId: string;
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  const { attachmentId, mailboxId, messageId, wsId } = await params;
  return withMailContext(request, wsId, async (ctx) => {
    const authorized = await getAuthorizedAttachment({
      attachmentId,
      ctx,
      mailboxId,
      messageId,
    });
    if (!authorized) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const requestedRange = request.headers.get('range');
    const range =
      requestedRange && /^bytes=\d*-\d*$/u.test(requestedRange)
        ? requestedRange
        : undefined;
    const object = await streamMailStoredObject({
      location: authorized.location,
      range,
    });
    const originalFilename = authorized.attachment.filename;
    const asciiFilename = originalFilename.replaceAll(
      /[^\u0020-\u007e]|["\\]/gu,
      '_'
    );
    const storedType = object.contentType?.trim();
    const contentType =
      storedType && storedType.toLowerCase() !== 'application/octet-stream'
        ? storedType
        : authorized.attachment.content_type ||
          storedType ||
          'application/octet-stream';
    const preview = mailAttachmentPreviewType(contentType, originalFilename);
    const inline =
      request.nextUrl.searchParams.get('download') !== '1' &&
      preview !== null &&
      preview.kind !== 'docx' &&
      (request.nextUrl.searchParams.get('preview') === '1' ||
        (preview.kind !== 'pdf' &&
          authorized.attachment.disposition === 'inline'));
    const encodedFilename = encodeURIComponent(originalFilename).replaceAll(
      /['()*]/gu,
      (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase()
    );
    const headers = new Headers({
      'Content-Security-Policy':
        "sandbox; default-src 'none'; frame-ancestors 'self'",
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `${
        inline ? 'inline' : 'attachment'
      }; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(originalFilename)}`,
      'Content-Type':
        preview && (inline || preview.kind === 'pdf')
          ? preview.contentType
          : contentType,
      'X-Content-Type-Options': 'nosniff',
    });
    if (object.contentLength != null) {
      headers.set('Content-Length', String(object.contentLength));
    }
    if (object.contentRange) headers.set('Content-Range', object.contentRange);
    if (object.etag) headers.set('ETag', object.etag);
    return new NextResponse(object.body, {
      headers,
      status: object.contentRange ? 206 : 200,
    });
  });
}
