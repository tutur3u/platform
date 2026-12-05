import {
  sha256,
  type BlobStore,
  type Queue as QueuePort,
  type Vector,
  type VectorIndex,
  type VectorMatch,
} from '@tuturuuu/research-core';

function objectKey(projectId: string, area: string, key: string): string {
  if (!projectId || !key)
    throw new TypeError('Project and object key are required');
  return `projects/${encodeURIComponent(projectId)}/${area}/${key}`;
}

export class R2BlobStore implements BlobStore {
  constructor(
    private readonly bucket: R2Bucket,
    private readonly area: 'documents' | 'pipeline' = 'documents'
  ) {}

  async put(
    projectId: string,
    key: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<void> {
    await this.bucket.put(objectKey(projectId, this.area, key), bytes, {
      httpMetadata: { contentType },
      onlyIf: { etagDoesNotMatch: '*' },
    });
  }

  async get(
    projectId: string,
    key: string,
    maxBytes: number
  ): Promise<Uint8Array | null> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
      throw new RangeError('Invalid read limit');
    const object = await this.bucket.get(objectKey(projectId, this.area, key), {
      range: { offset: 0, length: maxBytes },
    });
    if (!object) return null;
    if (object.size > maxBytes) {
      await object.body.cancel();
      throw new RangeError('Blob exceeds read limit');
    }
    return new Uint8Array(await object.arrayBuffer());
  }
}

export class CloudflareQueue<T> implements QueuePort<T> {
  constructor(private readonly binding: Queue<T>) {}

  async send(message: T): Promise<void> {
    await this.binding.send(message, { contentType: 'json' });
  }
}

export const embeddingDimensions = 1024;

export class VectorizeIndex implements VectorIndex {
  constructor(private readonly index: Vectorize) {}

  async upsert(projectId: string, vectors: readonly Vector[]): Promise<void> {
    if (vectors.length === 0) return;
    if (vectors.length > 100)
      throw new RangeError('Vector batch exceeds Research limit');
    const namespace = await sha256(projectId);
    const rows = await Promise.all(
      vectors.map(async ({ id, values, documentId }) => {
        if (
          values.length !== embeddingDimensions ||
          !values.every(Number.isFinite)
        ) {
          throw new TypeError('Invalid vector');
        }
        return {
          id: await sha256(JSON.stringify([projectId, id])),
          namespace,
          values: [...values],
          metadata: { id, documentId },
        };
      })
    );
    await this.index.upsert(rows);
  }

  async search(
    projectId: string,
    values: readonly number[],
    topK: number
  ): Promise<VectorMatch[]> {
    if (!Number.isSafeInteger(topK) || topK < 1 || topK > 50)
      throw new RangeError('Invalid match count');
    if (
      values.length !== embeddingDimensions ||
      !values.every(Number.isFinite)
    ) {
      throw new TypeError('Invalid vector');
    }
    const result = await this.index.query([...values], {
      namespace: await sha256(projectId),
      topK,
      returnMetadata: 'all',
    });
    return result.matches.flatMap(({ metadata, score }) =>
      typeof metadata?.id === 'string' &&
      typeof metadata.documentId === 'string'
        ? [{ id: metadata.id, documentId: metadata.documentId, score }]
        : []
    );
  }
}
