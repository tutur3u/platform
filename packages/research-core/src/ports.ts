import type {
  AuditEvent,
  DataBoundary,
  Document,
  Edge,
  Entity,
  Fact,
  GoldLabel,
  Project,
  ProjectPolicy,
  Review,
  ReviewSubmission,
  SourcePage,
} from './domain';
import type { PipelineScore } from './evidence';

export interface ResearchRecords {
  projects: Project;
  policies: ProjectPolicy;
  documents: Document;
  facts: Fact;
  entities: Entity;
  edges: Edge;
  reviews: Review;
  gold: GoldLabel;
  scores: PipelineScore;
  audit: AuditEvent;
}

export type Collection = keyof ResearchRecords;

export interface PageQuery {
  after?: string;
  limit?: number;
}

export interface RecordPage<T> {
  items: T[];
  next?: string;
}

/** Trusted storage. Request adapters authorize the actor before using a project scope. */
export interface Store {
  get<K extends Collection>(
    collection: K,
    projectId: string,
    id: string
  ): Promise<ResearchRecords[K] | null>;
  list<K extends Collection>(
    collection: K,
    projectId: string,
    query?: PageQuery
  ): Promise<RecordPage<ResearchRecords[K]>>;
  /** Replaces an editable record. Reviews, gold and audit are append-only. */
  put<K extends Collection>(
    collection: K,
    record: ResearchRecords[K]
  ): Promise<void>;
  /** Atomically inserts the records for one project, ignoring existing IDs. */
  insert<K extends Collection>(
    collection: K,
    records: readonly ResearchRecords[K][]
  ): Promise<void>;
  /** Records a review and its gold label atomically in one project. */
  saveReview(review: ReviewSubmission): Promise<GoldLabel>;
}

export interface BlobStore {
  /** Creates an immutable object. A retry with the same key keeps the first value. */
  put(
    projectId: string,
    key: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<void>;
  get(
    projectId: string,
    key: string,
    maxBytes: number
  ): Promise<Uint8Array | null>;
}

export interface Queue<T> {
  send(message: T): Promise<void>;
}

export interface Vector {
  id: string;
  values: readonly number[];
  documentId: string;
}

export interface VectorMatch {
  id: string;
  documentId: string;
  score: number;
}

export interface VectorIndex {
  upsert(projectId: string, vectors: readonly Vector[]): Promise<void>;
  search(
    projectId: string,
    values: readonly number[],
    topK: number
  ): Promise<VectorMatch[]>;
}

export interface ExtractionCandidate {
  claim: string;
  confidence: number;
  page: number;
  quote: string;
  entities: readonly { name: string; kind: string }[];
  relations: readonly { from: number; to: number; relation: string }[];
}

export interface ModelCall {
  policy: ProjectPolicy;
  modelId: string;
  hostId: string;
  boundary: DataBoundary;
}

export interface ModelRouter {
  extract(
    call: ModelCall,
    pages: readonly SourcePage[],
    promptVersion: string
  ): Promise<ExtractionCandidate[]>;
  embed(call: ModelCall, text: string): Promise<number[]>;
}

export interface Clock {
  now(): number;
}

export interface Identity {
  next(): string;
}
