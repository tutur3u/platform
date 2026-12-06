import type { Vector, VectorIndex, VectorMatch } from '@tuturuuu/research-core';
import { sha256 } from '@tuturuuu/research-core';
import {
  allowlistedInfraCredentialEnv,
  boundedJson,
  credentialFrom,
  infraCredentialAllowlist,
  serviceBaseUrl,
  type Env,
  type Fetch,
} from './http';
import {
  checkBatch,
  checkTopK,
  checkVector,
  projectNamespace,
} from './vectors';

export interface QdrantConfig {
  url: string;
  collection: string;
  /** RESEARCH_* variable that holds the Qdrant API key, if the server needs one. */
  apiKeyEnv?: string;
}

const collectionPattern = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const maxResponseBytes = 512 * 1024;
const timeoutMs = 15_000;

/** Qdrant point IDs are UUIDs or integers; derive a stable UUID per project and vector. */
async function pointId(namespace: string, id: string): Promise<string> {
  const hex = (await sha256(JSON.stringify([namespace, id]))).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Qdrant implementation of `VectorIndex` (REST API). One collection holds
 * every project; each point carries the sha256(projectId) namespace and every
 * search filters on it, like the Vectorize namespace. The collection must be
 * created by the operator with 1024-dimension cosine vectors.
 */
export class QdrantVectorIndex implements VectorIndex {
  private readonly baseUrl: string;
  private readonly collection: string;
  private readonly apiKeyEnv?: string;

  constructor(
    config: QdrantConfig,
    private readonly env: Env,
    private readonly request: Fetch = (url, init) => fetch(url, init)
  ) {
    this.baseUrl = serviceBaseUrl(config.url, 'vectors.url');
    if (!collectionPattern.test(config.collection ?? ''))
      throw new TypeError('vectors.collection is not a valid collection name');
    this.collection = config.collection;
    if (config.apiKeyEnv !== undefined)
      this.apiKeyEnv = allowlistedInfraCredentialEnv(
        config.apiKeyEnv,
        infraCredentialAllowlist.qdrantApiKey,
        'vectors.apiKeyEnv'
      );
  }

  private async call(
    method: 'PUT' | 'POST',
    path: string,
    body: object
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.apiKeyEnv)
      headers['api-key'] = credentialFrom(this.env, this.apiKeyEnv);
    const response = await this.request(
      `${this.baseUrl}/collections/${this.collection}${path}`,
      {
        method,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(body),
      }
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Qdrant request failed with status ${response.status}`);
    }
    return boundedJson(response, maxResponseBytes);
  }

  async upsert(projectId: string, vectors: readonly Vector[]): Promise<void> {
    if (vectors.length === 0) return;
    checkBatch(vectors);
    const namespace = await projectNamespace(projectId);
    const points = await Promise.all(
      vectors.map(async ({ id, values, documentId }) => ({
        id: await pointId(namespace, id),
        vector: [...values],
        payload: { namespace, id, documentId },
      }))
    );
    await this.call('PUT', '/points?wait=true', { points });
  }

  async search(
    projectId: string,
    values: readonly number[],
    topK: number
  ): Promise<VectorMatch[]> {
    checkTopK(topK);
    checkVector(values);
    const namespace = await projectNamespace(projectId);
    const result = (await this.call('POST', '/points/search', {
      vector: [...values],
      limit: topK,
      with_payload: true,
      filter: { must: [{ key: 'namespace', match: { value: namespace } }] },
    })) as { result?: unknown } | null;
    if (!Array.isArray(result?.result))
      throw new TypeError('Invalid Qdrant response');
    return (result.result as unknown[]).slice(0, topK).flatMap((entry) => {
      const point = entry as {
        score?: unknown;
        payload?: { namespace?: unknown; id?: unknown; documentId?: unknown };
      };
      const payload = point?.payload;
      return payload?.namespace === namespace &&
        typeof payload.id === 'string' &&
        typeof payload.documentId === 'string' &&
        typeof point.score === 'number'
        ? [
            {
              id: payload.id,
              documentId: payload.documentId,
              score: point.score,
            },
          ]
        : [];
    });
  }
}
