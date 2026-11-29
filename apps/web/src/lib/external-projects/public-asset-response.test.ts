import { expect, it, vi } from 'vitest';
import { readExternalProjectAssetBytes } from './asset-publication-bytes';
import { allowPublicAssetTransform } from './asset-transform-limit';
import { publicExternalProjectAssetResponse } from './public-asset-response';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  createWorkspaceStorageSignedReadUrl: async () =>
    'https://storage.test/recording.m4a',
  resolveWorkspaceStorageProvider: async () => ({ provider: 'r2' }),
}));

const { decode } = vi.hoisted(() => ({
  decode: vi.fn(() => ({
    metadata: async () => ({ pages: 1 }),
    webp: async () => Buffer.from('variant'),
    destroy: vi.fn(),
  })),
}));
vi.mock('../image-transform', () => ({
  getImageTransformer: async () => ({ decode }),
}));
vi.mock('@tuturuuu/utils/abuse-protection/edge', () => ({
  extractIPFromRequest: (headers: Headers) => headers.get('x-test-ip'),
}));

it('reuses transformed bytes only for the matching verified cache key and dimensions', async () => {
  const object = { buffer: Buffer.from('original'), contentType: 'image/png' };
  const read = (key: string, width: number) =>
    publicExternalProjectAssetResponse(object, { width }, {}, null, key);
  expect(await (await read('test/revision-1/digest-1', 512))?.text()).toBe(
    'variant'
  );
  expect(await (await read('test/revision-1/digest-1', 512))?.text()).toBe(
    'variant'
  );
  expect(decode).toHaveBeenCalledTimes(1);
  await read('test/revision-1/digest-1', 1200);
  await read('test/revision-2/digest-2', 512);
  expect(decode).toHaveBeenCalledTimes(3);
});

it('limits one IP without blocking a second IP', () => {
  const first = new Headers({ 'x-test-ip': '192.0.2.1' });
  for (let attempt = 0; attempt < 60; attempt++)
    expect(allowPublicAssetTransform(first)).toBe(true);
  expect(allowPublicAssetTransform(first)).toBe(false);
  expect(
    allowPublicAssetTransform(new Headers({ 'x-test-ip': '192.0.2.2' }))
  ).toBe(true);
});

it.each([
  [null, 200, null, '0123456789'],
  ['bytes=2-5', 206, 'bytes 2-5/10', '2345'],
  ['bytes=-3', 206, 'bytes 7-9/10', '789'],
  ['bytes=6-', 206, 'bytes 6-9/10', '6789'],
  ['bytes=10-15', 416, 'bytes */10', ''],
] as const)(
  'serves .m4a inline for range %s',
  async (range, status, contentRange, body) => {
    const response = await publicExternalProjectAssetResponse(
      {
        buffer: Buffer.from('0123456789'),
        contentType: 'audio/mp4; codecs=mp4a.40.2',
      },
      undefined,
      {},
      range,
      'recording.m4a'
    );
    expect(response?.status).toBe(status);
    expect(response?.headers.get('Content-Type')).toBe('audio/mp4');
    expect(response?.headers.get('Content-Disposition')).toBeNull();
    expect(response?.headers.get('Content-Range')).toBe(contentRange);
    if (status !== 416) {
      expect(response?.headers.get('Accept-Ranges')).toBe('bytes');
    }
    await expect(response?.text()).resolves.toBe(body);
  }
);

it.each([null, 'application/octet-stream', 'audio/mp4'])(
  'resolves the .m4a MIME type from stored metadata %s',
  async (contentType) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([1, 2, 3]), {
        headers: contentType ? { 'Content-Type': contentType } : {},
      })
    );
    try {
      const object = await readExternalProjectAssetBytes(
        'ws-1',
        'external-projects/recording.m4a'
      );
      expect(object?.contentType).toBe('audio/mp4');
    } finally {
      fetch.mockRestore();
    }
  }
);
