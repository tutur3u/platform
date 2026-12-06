import type { BlobStore, Clock } from '@tuturuuu/research-core';
import {
  allowlistedInfraCredentialEnv,
  boundedBytes,
  credentialFrom,
  infraCredentialAllowlist,
  serviceBaseUrl,
  type Env,
  type Fetch,
} from './http';
import { sha256Hex, signV4, uriEncode } from './sigv4';

export interface S3Config {
  /** https endpoint of the S3-compatible store, or http on loopback only. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyIdEnv: string;
  secretAccessKeyEnv: string;
  sessionTokenEnv?: string;
}

const bucketPattern = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const regionPattern = /^[a-z0-9-]{1,32}$/;
const timeoutMs = 30_000;
const maxPutBytes = 64 * 1024 * 1024;

export function checkS3Config(config: S3Config): S3Config {
  serviceBaseUrl(config.endpoint, 'blobs.endpoint');
  if (!bucketPattern.test(config.bucket ?? '') || config.bucket.includes('..'))
    throw new TypeError('blobs.bucket is not a valid bucket name');
  if (!regionPattern.test(config.region ?? ''))
    throw new TypeError('blobs.region is not a valid region');
  allowlistedInfraCredentialEnv(
    config.accessKeyIdEnv,
    infraCredentialAllowlist.s3AccessKeyId,
    'blobs.accessKeyIdEnv'
  );
  allowlistedInfraCredentialEnv(
    config.secretAccessKeyEnv,
    infraCredentialAllowlist.s3SecretAccessKey,
    'blobs.secretAccessKeyEnv'
  );
  if (config.sessionTokenEnv !== undefined)
    allowlistedInfraCredentialEnv(
      config.sessionTokenEnv,
      infraCredentialAllowlist.s3SessionToken,
      'blobs.sessionTokenEnv'
    );
  return config;
}

/**
 * S3-compatible implementation of `BlobStore` (MinIO, Ceph RGW, Garage, AWS
 * S3), path-style addressed and SigV4-signed. Keys follow the R2 layout
 * (`projects/<projectId>/<area>/<key>`). `put` is create-only through
 * `If-None-Match: *`, so a retry keeps the first value; `get` reads at most
 * `maxBytes` with a ranged request. Credentials are read from the named
 * `RESEARCH_*` variables on each request and never logged.
 */
export class S3BlobStore implements BlobStore {
  private readonly endpoint: string;

  constructor(
    private readonly config: S3Config,
    private readonly env: Env,
    private readonly clock: Clock,
    private readonly area: 'documents' | 'pipeline' = 'documents',
    private readonly request: Fetch = (url, init) => fetch(url, init)
  ) {
    checkS3Config(config);
    this.endpoint = serviceBaseUrl(config.endpoint, 'blobs.endpoint');
  }

  private objectUrl(projectId: string, key: string): URL {
    if (!projectId || !key)
      throw new TypeError('Project and object key are required');
    const path = ['projects', projectId, this.area, ...key.split('/')]
      .map((segment) => {
        if (!segment || segment === '.' || segment === '..')
          throw new TypeError('Invalid object key');
        return uriEncode(segment);
      })
      .join('/');
    return new URL(`${this.endpoint}/${this.config.bucket}/${path}`);
  }

  private async send(
    method: 'GET' | 'PUT',
    url: URL,
    headers: Record<string, string>,
    body?: Uint8Array
  ): Promise<Response> {
    const { config, env } = this;
    const signed = await signV4(
      {
        method,
        url,
        headers,
        payloadHash: await sha256Hex(body ?? new Uint8Array(0)),
      },
      {
        accessKeyId: credentialFrom(env, config.accessKeyIdEnv),
        secretAccessKey: credentialFrom(env, config.secretAccessKeyEnv),
        ...(config.sessionTokenEnv
          ? { sessionToken: credentialFrom(env, config.sessionTokenEnv) }
          : {}),
      },
      config.region,
      new Date(this.clock.now())
    );
    return this.request(url.href, {
      method,
      headers: signed,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      ...(body ? { body: body as Uint8Array<ArrayBuffer> } : {}),
    });
  }

  async put(
    projectId: string,
    key: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<void> {
    if (bytes.byteLength > maxPutBytes)
      throw new RangeError('Blob exceeds upload limit');
    const response = await this.send(
      'PUT',
      this.objectUrl(projectId, key),
      { 'content-type': contentType, 'if-none-match': '*' },
      bytes
    );
    await response.body?.cancel();
    // 412: the object exists, so the first value is kept, as on R2.
    if (response.ok || response.status === 412) return;
    throw new Error(`Object store write failed with status ${response.status}`);
  }

  async get(
    projectId: string,
    key: string,
    maxBytes: number
  ): Promise<Uint8Array | null> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new RangeError('Invalid read limit');
    const response = await this.send('GET', this.objectUrl(projectId, key), {
      range: `bytes=0-${maxBytes - 1}`,
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    // An empty object cannot satisfy a range.
    if (response.status === 416) {
      await response.body?.cancel();
      return new Uint8Array(0);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `Object store read failed with status ${response.status}`
      );
    }
    const total = /\/(\d+)$/.exec(
      response.headers.get('content-range') ?? ''
    )?.[1];
    const size = Number(total ?? response.headers.get('content-length') ?? 0);
    if (size > maxBytes) {
      await response.body?.cancel();
      throw new RangeError('Blob exceeds read limit');
    }
    return boundedBytes(response, maxBytes);
  }
}
