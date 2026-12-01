import {
  readMailStoredObject,
  streamMailStoredObject,
} from '../../src/lib/mail/storage';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const provider = url.searchParams.get('provider') === 's3' ? 's3' : 'r2';
    const location = {
      bucketName: url.searchParams.get('bucket') ?? 'mail-fixture',
      objectKey:
        url.searchParams.get('key') ??
        'attachments/EduFest2026-Info[VN-ENG].pdf',
      provider,
    };

    if (url.searchParams.get('mode') === 'read') {
      const bytes = await readMailStoredObject(location);
      return new Response(bytes, {
        headers: { 'Content-Type': 'application/pdf' },
      });
    }

    const range = request.headers.get('range') ?? undefined;
    const object = await streamMailStoredObject({ location, range });
    const headers = new Headers({
      'Content-Type': object.contentType ?? 'application/octet-stream',
    });
    if (object.contentLength != null) {
      headers.set('Content-Length', String(object.contentLength));
    }
    if (object.contentRange) {
      headers.set('Content-Range', object.contentRange);
    }
    return new Response(object.body, {
      headers,
      status: object.contentRange ? 206 : 200,
    });
  },
};
