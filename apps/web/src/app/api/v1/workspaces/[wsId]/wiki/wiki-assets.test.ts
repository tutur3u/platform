import { createHash } from 'node:crypto';
import {
  PLAIN_JPEG,
  PLAIN_PNG,
  PLAIN_WEBP,
  TAGGED_JPEG,
  TAGGED_WEBP,
} from '@tuturuuu/storage-core/image-metadata-strip.fixtures';
import { MAX_WIKI_ASSET_BYTES } from '@tuturuuu/wiki-core/source/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  context,
  setWikiFixture,
  wikiFixtureMocks,
  wsId,
} from './_wiki-route-test-fixtures';
import { POST as upload } from './spaces/[space]/assets/route';
import { GET as serve } from './spaces/[space]/assets/[sha256]/route';

const storage = vi.hoisted(() => {
  class WorkspaceStorageError extends Error {
    constructor(
      message: string,
      readonly status = 500
    ) {
      super(message);
    }
  }
  return {
    WorkspaceStorageError,
    objects: new Map<string, Uint8Array>(),
    upload: vi.fn(),
    download: vi.fn(),
  };
});

vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  WorkspaceStorageError: storage.WorkspaceStorageError,
  resolveWorkspaceStorageProvider: async () => ({ provider: 'supabase' }),
  uploadWorkspaceStorageFileDirectToProvider: storage.upload,
  downloadWorkspaceStorageObjectForProvider: storage.download,
}));

const mocks = wikiFixtureMocks();
const sha = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
const base = `https://example.test/api/v1/workspaces/${wsId}/wiki/spaces`;
const assetContext = (digest: string, space = 'guide') => ({
  params: Promise.resolve({ wsId, space, sha256: digest }),
});
const put = (space: string, digest: string, bytes: Uint8Array) =>
  storage.objects.set(
    `${wsId}/.tuturuuu/wiki-assets/${space}/${digest}`,
    bytes
  );

const GIF = new Uint8Array([
  ...new TextEncoder().encode('GIF89a'),
  1,
  0,
  1,
  0,
  0x80,
  0,
  0,
  0,
  0,
  0,
  0xff,
  0xff,
  0xff,
  0x21,
  0xfe,
  3,
  ...new TextEncoder().encode('XMP'),
  0,
  0x2c,
  0,
  0,
  0,
  0,
  1,
  0,
  1,
  0,
  0,
  2,
  2,
  0x44,
  1,
  0,
  0x3b,
]);

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1)
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Copies of the 16x8 fixtures that declare another size in their headers. */
function resized(
  format: 'png' | 'jpeg' | 'vp8' | 'vp8x',
  width: number,
  height: number
) {
  const source = {
    png: PLAIN_PNG,
    jpeg: PLAIN_JPEG,
    vp8: PLAIN_WEBP,
    vp8x: TAGGED_WEBP,
  }[format];
  const bytes = new Uint8Array(source);
  const view = new DataView(bytes.buffer);
  if (format === 'png') {
    view.setUint32(16, width);
    view.setUint32(20, height);
    view.setUint32(29, crc32(bytes.subarray(12, 29)));
  } else if (format === 'jpeg') {
    const sof = bytes.findIndex(
      (byte, index) => byte === 0xff && bytes[index + 1] === 0xc0
    );
    view.setUint16(sof + 5, height);
    view.setUint16(sof + 7, width);
  } else if (format === 'vp8') {
    view.setUint16(26, width, true);
    view.setUint16(28, height, true);
  } else {
    for (const [at, value] of [
      [24, width - 1],
      [27, height - 1],
    ] as const) {
      bytes[at] = value & 0xff;
      bytes[at + 1] = (value >> 8) & 0xff;
      bytes[at + 2] = (value >> 16) & 0xff;
    }
  }
  return bytes;
}

function post(body: BodyInit, headers: Record<string, string> = {}) {
  return upload(
    new Request(`${base}/guide/assets`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fixture', ...headers },
      body,
    }),
    context()
  );
}

function get(digest: string, space = 'guide') {
  return serve(
    new Request(`${base}/${space}/assets/${digest}`, {
      headers: { Authorization: 'Bearer fixture' },
    }),
    assetContext(digest, space)
  );
}

beforeEach(() => {
  storage.objects.clear();
  storage.upload.mockImplementation(
    async (ws: string, _provider: string, path: string, bytes: Uint8Array) => {
      const key = `${ws}/${path}`;
      if (storage.objects.has(key))
        throw new storage.WorkspaceStorageError('File already exists', 409);
      storage.objects.set(key, bytes);
      return { path };
    }
  );
  storage.download.mockImplementation(
    async (ws: string, _provider: string, path: string) => {
      const buffer = storage.objects.get(`${ws}/${path}`);
      if (!buffer) throw new storage.WorkspaceStorageError('Not found', 404);
      return { buffer, contentType: 'text/html' };
    }
  );
});

describe('Wiki asset upload', () => {
  it('stores editor images by the digest of their metadata-free bytes', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const res = await post(new Blob([TAGGED_JPEG]), {
      'Content-Type': 'image/png',
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    const [, , path, stored] = storage.upload.mock.calls[0] as [
      string,
      string,
      string,
      Uint8Array,
    ];
    expect(stored.byteLength).toBeLessThan(TAGGED_JPEG.byteLength);
    expect(body).toEqual({
      sha256: sha(stored),
      url: `/api/v1/workspaces/${wsId}/wiki/spaces/guide/assets/${sha(stored)}`,
      content_type: 'image/jpeg',
      size: stored.byteLength,
    });
    expect(path).toBe(`.tuturuuu/wiki-assets/visible/${sha(stored)}`);
    expect(storage.upload.mock.calls[0]?.[4]).toMatchObject({
      contentType: 'image/jpeg',
      upsert: false,
    });
    // Identical bytes resolve to the existing object.
    expect((await post(new Blob([TAGGED_JPEG]))).status).toBe(201);
    expect(storage.objects.size).toBe(1);
  });

  it('accepts PNG, JPEG and WebP within the dimension bounds', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    for (const [bytes, type] of [
      [PLAIN_PNG, 'image/png'],
      [PLAIN_JPEG, 'image/jpeg'],
      [PLAIN_WEBP, 'image/webp'],
      [TAGGED_WEBP, 'image/webp'],
      [resized('png', 16_384, 1), 'image/png'],
      [resized('jpeg', 8000, 8000), 'image/jpeg'],
    ] as const) {
      const res = await post(new Blob([bytes]));
      expect(res.status).toBe(201);
      await expect(res.json()).resolves.toMatchObject({ content_type: type });
    }
  });

  it('refuses GIF and images declaring oversized dimensions', async () => {
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const gif = await post(new Blob([GIF]), { 'Content-Type': 'image/gif' });
    expect(gif.status).toBe(415);
    for (const bytes of [
      resized('png', 65_535, 65_535),
      resized('png', 16_385, 1),
      resized('jpeg', 65_535, 65_535),
      resized('jpeg', 8001, 8000),
      resized('jpeg', 16, 0),
      // VP8 caps each side at 16383, so the pixel bound applies.
      resized('vp8', 16_383, 16_383),
      resized('vp8x', 65_535, 65_535),
      resized('vp8x', 16_385, 1),
    ]) {
      const res = await post(new Blob([bytes]));
      expect(res.status).toBe(422);
      await expect(res.json()).resolves.toEqual({
        message: 'Images may be at most 16384 pixels a side and 64 megapixels',
      });
    }
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('refuses viewers, non-raster types, malformed images and oversize bodies', async () => {
    expect((await post(new Blob([PLAIN_PNG]))).status).toBe(403);
    setWikiFixture({ roles: [{ space_id: 'visible', role: 'editor' }] });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>';
    for (const [body, status] of [
      [svg, 415],
      ['<html><body>hi</body></html>', 415],
      [new Uint8Array([0xff, 0xd8, 0x00, 0x01]), 422],
      [new Uint8Array(0), 400],
      [new Uint8Array(MAX_WIKI_ASSET_BYTES + 1), 413],
    ] as const) {
      const res = await post(new Blob([body]), { 'Content-Type': 'image/png' });
      expect(res.status).toBe(status);
    }
    const declared = await post(new Blob([PLAIN_PNG]), {
      'Content-Length': String(MAX_WIKI_ASSET_BYTES + 1),
    });
    expect(declared.status).toBe(413);
    expect(storage.upload).not.toHaveBeenCalled();
  });
});

describe('Wiki asset serving', () => {
  it('serves readable images inline with private, non-sniffable headers', async () => {
    put('visible', sha(PLAIN_PNG), PLAIN_PNG);
    const res = await get(sha(PLAIN_PNG));
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PLAIN_PNG);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'cache-control': 'private, no-store',
      'content-type': 'image/png',
      'content-disposition': `inline; filename="${sha(PLAIN_PNG)}.png"`,
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
    });
  });

  it('downloads anything outside the PNG, JPEG and WebP allowlist', async () => {
    const html = new TextEncoder().encode('<script>alert(1)</script>');
    for (const bytes of [html, GIF]) {
      put('visible', sha(bytes), bytes);
      const res = await get(sha(bytes));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/octet-stream');
      expect(res.headers.get('content-disposition')).toBe(
        `attachment; filename="${sha(bytes)}.bin"`
      );
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });

  it('returns 404 without bytes for unreadable spaces, other spaces and bad digests', async () => {
    const digest = sha(PLAIN_PNG);
    put('secret', digest, PLAIN_PNG);
    put('visible', sha(new Uint8Array([1])), PLAIN_PNG);
    for (const res of [
      // Stored only in the restricted space: reading it through `guide` misses.
      await get(digest),
      // The restricted space itself is unreadable for this member.
      await get(digest, 'secret'),
      // The object under this digest holds other bytes.
      await get(sha(new Uint8Array([1]))),
      await get('A'.repeat(64)),
      await get('../secret'),
    ]) {
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await res.text()).not.toContain('PNG');
    }
    expect(
      storage.download.mock.calls.every(([, , path]) =>
        String(path).startsWith('.tuturuuu/wiki-assets/visible/')
      )
    ).toBe(true);
  });

  it('checks access on every request, before any storage read', async () => {
    put('visible', sha(PLAIN_PNG), PLAIN_PNG);
    mocks.getMembership.mockResolvedValue({ ok: false });
    expect((await get(sha(PLAIN_PNG))).status).toBe(404);
    const anonymous = await serve(
      new Request(`${base}/guide/assets/${sha(PLAIN_PNG)}`),
      assetContext(sha(PLAIN_PNG))
    );
    expect(anonymous.status).toBe(401);
    expect(storage.download).not.toHaveBeenCalled();
  });
});
