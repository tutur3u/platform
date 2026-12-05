import type { ModelDescriptor } from './domain';
import type {
  BlobStore,
  Clock,
  ExtractionCandidate,
  Identity,
  ModelCall,
  ModelRouter,
  Queue,
  Vector,
  VectorIndex,
  VectorMatch,
} from './ports';
import { isModelAllowed } from './records';

export { MemoryPipelineStore } from './memory-pipeline';
export { MemoryStore } from './memory-store';

export class MemoryBlobStore implements BlobStore {
  private readonly blobs = new Map<string, Uint8Array>();

  async put(projectId: string, key: string, bytes: Uint8Array): Promise<void> {
    const scopedKey = JSON.stringify([projectId, key]);
    if (!this.blobs.has(scopedKey)) this.blobs.set(scopedKey, bytes.slice());
  }

  async get(
    projectId: string,
    key: string,
    maxBytes: number
  ): Promise<Uint8Array | null> {
    const bytes = this.blobs.get(JSON.stringify([projectId, key]));
    if (!bytes) return null;
    if (bytes.length > maxBytes)
      throw new RangeError('Blob exceeds read limit');
    return bytes.slice();
  }
}

export class MemoryQueue<T> implements Queue<T> {
  readonly messages: T[] = [];

  async send(message: T): Promise<void> {
    this.messages.push(structuredClone(message));
  }
}

export class MemoryClock implements Clock {
  constructor(public time = 0) {}

  now(): number {
    return this.time;
  }
}

export class SequentialIdentity implements Identity {
  private sequence = 0;

  constructor(private readonly prefix = 'id') {}

  next(): string {
    return `${this.prefix}-${++this.sequence}`;
  }
}

function cosine(left: readonly number[], right: readonly number[]): number {
  const norm = Math.hypot(...left) * Math.hypot(...right);
  return norm === 0
    ? 0
    : left.reduce((sum, value, index) => sum + value * (right[index] ?? 0), 0) /
        norm;
}

export class MemoryVectorIndex implements VectorIndex {
  private readonly projects = new Map<string, Map<string, Vector>>();

  async upsert(projectId: string, vectors: readonly Vector[]): Promise<void> {
    const project = this.projects.get(projectId) ?? new Map<string, Vector>();
    this.projects.set(projectId, project);
    for (const vector of vectors)
      project.set(vector.id, structuredClone(vector));
  }

  async search(
    projectId: string,
    values: readonly number[],
    topK: number
  ): Promise<VectorMatch[]> {
    return [...(this.projects.get(projectId)?.values() ?? [])]
      .filter((vector) => values.length === vector.values.length)
      .map((vector) => ({
        id: vector.id,
        documentId: vector.documentId,
        score: cosine(values, vector.values),
      }))
      .sort(
        (left, right) =>
          right.score - left.score || left.id.localeCompare(right.id)
      )
      .slice(0, topK);
  }
}

/** Fixture router also applies the same deny-by-default policy as runtime routers. */
export class MemoryModelRouter implements ModelRouter {
  readonly calls: { purpose: 'extract' | 'embed'; modelId: string }[] = [];

  constructor(
    private readonly models: readonly ModelDescriptor[],
    private readonly candidates: readonly ExtractionCandidate[] = [],
    private readonly vector: readonly number[] = []
  ) {}

  async extract(call: ModelCall): Promise<ExtractionCandidate[]> {
    this.check(call, 'extract');
    return structuredClone([...this.candidates]);
  }

  async embed(call: ModelCall): Promise<number[]> {
    this.check(call, 'embed');
    return [...this.vector];
  }

  private check(call: ModelCall, purpose: 'extract' | 'embed'): void {
    const model = this.models.find(
      ({ id, host }) => call.modelId === id && call.hostId === host.id
    );
    if (!model || !isModelAllowed(call.policy, model, call.boundary, purpose)) {
      throw new TypeError('Model not permitted');
    }
    this.calls.push({ purpose, modelId: model.id });
  }
}
