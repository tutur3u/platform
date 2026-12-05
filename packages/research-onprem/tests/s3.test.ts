import { MemoryClock } from '@tuturuuu/research-core/memory';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { S3BlobStore, signV4, sha256Hex, type S3Config } from '../src';
import { fakeS3 } from './helpers/fakes';

describe('SigV4', () => {
  test('matches the published AWS S3 GET Object example signature', async () => {
    // AWS S3 docs, "Signature Calculations for the Authorization Header", Example: GET Object.
    const headers = await signV4(
      {
        method: 'GET',
        url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
        headers: { range: 'bytes=0-9' },
        payloadHash: await sha256Hex(''),
      },
      {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      },
      'us-east-1',
      new Date('2013-05-24T00:00:00Z')
    );
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
    );
    expect(headers).not.toHaveProperty('host');
  });
});

const env = {
  RESEARCH_S3_ACCESS_KEY_ID: 'AKIDFIXTURE',
  RESEARCH_S3_SECRET_ACCESS_KEY: 'sentinel-sentinel-sentinel',
};
const servers: { close: () => Promise<void> }[] = [];
afterAll(async () => Promise.all(servers.map((s) => s.close())));

async function store(
  patch: Partial<S3Config> = {},
  overrides: Record<string, string | undefined> = {}
) {
  const server = await fakeS3(env.RESEARCH_S3_ACCESS_KEY_ID);
  servers.push(server);
  const blobs = new S3BlobStore(
    {
      endpoint: server.url,
      bucket: 'research-files',
      region: 'us-east-1',
      accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
      secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
      ...patch,
    },
    { ...env, ...overrides },
    new MemoryClock(Date.UTC(2026, 11, 6))
  );
  return { blobs, server };
}

describe('S3BlobStore', () => {
  test('uses the R2 key layout, path-style, with each segment encoded', async () => {
    const { blobs, server } = await store();
    await blobs.put(
      'project/a b',
      'files/abc',
      new Uint8Array([1]),
      'application/octet-stream'
    );
    expect([...server.objects.keys()]).toEqual([
      '/research-files/projects/project/a b/documents/files/abc',
    ]);
    expect(server.requests[0]?.authorization).toMatch(
      /SignedHeaders=content-type;host;if-none-match;x-amz-content-sha256;x-amz-date,/
    );
  });

  test('refuses keys that could walk out of the project prefix', async () => {
    const { blobs } = await store();
    for (const key of ['../x', 'files/../../other', 'files//x', './x', ''])
      await expect(
        blobs.put('p', key, new Uint8Array([1]), 'text/plain')
      ).rejects.toThrow();
  });

  test('reads credentials from the named variables per request and never puts them in errors', async () => {
    const { blobs, server } = await store(
      {},
      { RESEARCH_S3_SECRET_ACCESS_KEY: undefined }
    );
    const error = await blobs
      .put('p', 'files/a', new Uint8Array([1]), 'text/plain')
      .catch((e: Error) => e);
    expect(String(error)).toContain('RESEARCH_S3_SECRET_ACCESS_KEY');
    expect(server.requests).toHaveLength(0);
    const wrongKey = await store(
      {},
      { RESEARCH_S3_ACCESS_KEY_ID: 'AKIDOTHER' }
    );
    const denied = await wrongKey.blobs
      .put('p', 'files/a', new Uint8Array([1]), 'text/plain')
      .catch((e: Error) => e);
    expect(String(denied)).toBe(
      'Error: Object store write failed with status 403'
    );
    for (const request of [...server.requests, ...wrongKey.server.requests])
      expect(request.authorization).not.toContain(
        env.RESEARCH_S3_SECRET_ACCESS_KEY
      );
  });

  test('sends a session token when configured', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 200 }));
    const blobs = new S3BlobStore(
      {
        endpoint: 'https://s3.example.com',
        bucket: 'research-files',
        region: 'eu-west-1',
        accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
        secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
        sessionTokenEnv: 'RESEARCH_S3_SESSION_TOKEN',
      },
      { ...env, RESEARCH_S3_SESSION_TOKEN: 'token-value' },
      new MemoryClock(0),
      'pipeline',
      transport
    );
    await blobs.put('p', 'k', new Uint8Array([1]), 'text/plain');
    const [url, init] = transport.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      'https://s3.example.com/research-files/projects/p/pipeline/k'
    );
    expect(
      (init.headers as Record<string, string>)['x-amz-security-token']
    ).toBe('token-value');
    expect(init.redirect).toBe('error');
  });

  test('reads an empty object and accepts only https or loopback http endpoints and RESEARCH_* names', async () => {
    const { blobs } = await store();
    await blobs.put('p', 'files/empty', new Uint8Array(0), 'text/plain');
    expect(await blobs.get('p', 'files/empty', 10)).toEqual(new Uint8Array(0));
    const base = {
      bucket: 'research-files',
      region: 'us-east-1',
      accessKeyIdEnv: 'RESEARCH_S3_ACCESS_KEY_ID',
      secretAccessKeyEnv: 'RESEARCH_S3_SECRET_ACCESS_KEY',
    };
    for (const endpoint of [
      'http://minio.lan:9000',
      'http://10.0.0.2:9000',
      'https://key:secret@s3.example.com',
      'https://s3.example.com?x=1',
    ])
      expect(
        () => new S3BlobStore({ ...base, endpoint }, env, new MemoryClock(0))
      ).toThrow('loopback');
    for (const patch of [
      { accessKeyIdEnv: 'AWS_ACCESS_KEY_ID' },
      { secretAccessKeyEnv: 'AWS_SECRET_ACCESS_KEY' },
      { secretAccessKeyEnv: 'literal-secret-value' },
      { sessionTokenEnv: 'AWS_SESSION_TOKEN' },
    ])
      expect(
        () =>
          new S3BlobStore(
            { ...base, endpoint: 'https://s3.example.com', ...patch },
            env,
            new MemoryClock(0)
          ),
        JSON.stringify(patch)
      ).toThrow('RESEARCH_*');
    expect(
      () =>
        new S3BlobStore(
          { ...base, endpoint: 'https://s3.example.com', bucket: 'Bad_Bucket' },
          env,
          new MemoryClock(0)
        )
    ).toThrow('bucket');
  });
});
