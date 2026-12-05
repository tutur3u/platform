import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    na += (a[i] ?? 0) ** 2;
    nb += (b[i] ?? 0) ** 2;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** In-memory R2 bucket with the semantics R2BlobStore relies on. */
export function fakeR2() {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    async put(
      key: string,
      bytes: Uint8Array,
      options?: { onlyIf?: { etagDoesNotMatch?: string } }
    ) {
      if (options?.onlyIf?.etagDoesNotMatch === '*' && objects.has(key))
        return null;
      objects.set(key, new Uint8Array(bytes));
      return {};
    },
    async get(
      key: string,
      options?: { range?: { offset: number; length: number } }
    ) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      const { offset = 0, length = bytes.byteLength } = options?.range ?? {};
      const part = bytes.slice(offset, offset + length);
      return {
        size: bytes.byteLength,
        body: { cancel: async () => undefined },
        arrayBuffer: async () =>
          part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength),
      };
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects };
}

/** In-memory Vectorize index with cosine scores and namespace filtering. */
export function fakeVectorize() {
  const rows = new Map<
    string,
    { namespace: string; values: number[]; metadata: Record<string, string> }
  >();
  const index = {
    async upsert(
      vectors: {
        id: string;
        namespace: string;
        values: number[];
        metadata: Record<string, string>;
      }[]
    ) {
      for (const vector of vectors) rows.set(vector.id, vector);
      return { mutationId: 'fixture' };
    },
    async query(
      values: number[],
      options: { namespace: string; topK: number }
    ) {
      const matches = [...rows.values()]
        .filter((row) => row.namespace === options.namespace)
        .map((row) => ({
          score: cosine(values, row.values),
          metadata: row.metadata,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, options.topK);
      return { matches, count: matches.length };
    },
  };
  return { index: index as unknown as Vectorize, rows };
}

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function listen(
  server: Server
): Promise<{ url: string; close: () => Promise<void> }> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * Loopback S3-compatible server: path-style objects, create-only PUT through
 * If-None-Match, ranged GET with Content-Range. It records each request's
 * authorization header so tests can check signing and credential handling.
 */
export async function fakeS3(accessKeyId: string) {
  const objects = new Map<string, Buffer>();
  const requests: { method: string; path: string; authorization: string }[] =
    [];
  const server = createServer(async (request, response) => {
    const authorization = String(request.headers.authorization ?? '');
    const path = decodeURIComponent(
      new URL(request.url ?? '/', 'http://x').pathname
    );
    requests.push({ method: request.method ?? '', path, authorization });
    if (
      !authorization.startsWith(`AWS4-HMAC-SHA256 Credential=${accessKeyId}/`)
    ) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === 'PUT') {
      const data = await body(request);
      if (request.headers['if-none-match'] === '*' && objects.has(path)) {
        response.writeHead(412).end();
        return;
      }
      objects.set(path, data);
      response.writeHead(200).end();
      return;
    }
    const object = objects.get(path);
    if (!object) {
      response.writeHead(404).end();
      return;
    }
    const range = /^bytes=0-(\d+)$/.exec(String(request.headers.range ?? ''));
    if (!range) {
      response.writeHead(200, { 'content-length': object.length }).end(object);
      return;
    }
    if (object.length === 0) {
      response.writeHead(416).end();
      return;
    }
    const end = Math.min(Number(range[1]), object.length - 1);
    response
      .writeHead(206, { 'content-range': `bytes 0-${end}/${object.length}` })
      .end(object.subarray(0, end + 1));
  });
  return { ...(await listen(server)), objects, requests };
}

/** Loopback Qdrant REST server (points upsert and filtered search). */
export async function fakeQdrant(apiKey?: string) {
  const points = new Map<
    string,
    { vector: number[]; payload: Record<string, string> }
  >();
  const requests: { method: string; path: string }[] = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    requests.push({ method: request.method ?? '', path });
    if (apiKey && request.headers['api-key'] !== apiKey) {
      response.writeHead(401).end();
      return;
    }
    const input = JSON.parse((await body(request)).toString() || '{}');
    if (request.method === 'PUT' && path.endsWith('/points')) {
      for (const point of input.points) points.set(point.id, point);
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end('{"result":{"status":"completed"}}');
      return;
    }
    if (request.method === 'POST' && path.endsWith('/points/search')) {
      const namespace = input.filter?.must?.[0]?.match?.value;
      const result = [...points.entries()]
        .filter(([, point]) => point.payload.namespace === namespace)
        .map(([id, point]) => ({
          id,
          score: cosine(input.vector, point.vector),
          payload: point.payload,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, input.limit);
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ result }));
      return;
    }
    response.writeHead(404).end();
  });
  return { ...(await listen(server)), points, requests };
}
