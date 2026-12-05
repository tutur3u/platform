/**
 * Data ports for the Add data, Review and Explore screens. Screens talk to
 * these interfaces only, through TanStack Query, so the fixture adapters can
 * be swapped for the real ones without UI changes.
 *
 * Owner rule: every call names a project and nothing else about ownership.
 * A real adapter resolves the project's owner workspace from the store and
 * authorizes its own actor against it; no caller ever supplies an owner
 * workspace.
 */
import type {
  DataBoundary,
  DocumentKind,
  ModelAllowlistEntry,
  ModelHost,
  ReviewDecision,
  ReviewTarget,
  SourceSpan,
} from '@tuturuuu/research-core';
import type { ResearchLocale } from '../../../cloudflare/routing';

export interface ProjectScope {
  projectId: string;
}

// ---- Policy (read) ------------------------------------------------------

export interface ProjectBoundaryView {
  dataBoundary: DataBoundary;
  /** Allowed models grouped by the host that runs them. */
  hosts: { host: ModelHost; models: ModelAllowlistEntry[] }[];
}

export interface ProjectPolicySource {
  boundary(input: ProjectScope): Promise<ProjectBoundaryView>;
}

// ---- Review (read + answer) --------------------------------------------

export type ReviewLane = 'facts' | 'ideas';

/** Why the model asked for a check; the UI words each reason. */
export type UncertaintyReason =
  | 'ambiguous-date'
  | 'blurry-scan'
  | 'handwriting'
  | 'name-variant'
  | 'single-source'
  | 'conflicting-sources';

export interface ReviewExcerpt {
  documentId: string;
  fileName: string;
  /** One-based page. */
  page: number;
  /** The page's extracted text; rendered as plain text only. */
  text: string;
  /** Spans on this page, zero-based UTF-16, end exclusive. */
  spans: SourceSpan[];
  /** Where the original opens, if anywhere; filtered by safeExternalHref. */
  href: string | null;
}

export interface ReviewQueueItem {
  target: ReviewTarget;
  claim: string;
  confidence: number;
  excerpt: ReviewExcerpt;
  uncertainty: UncertaintyReason | null;
}

export interface ReviewQueue {
  lane: ReviewLane;
  /** Items still waiting, in review order. */
  items: ReviewQueueItem[];
  answered: number;
  total: number;
}

export interface ReviewQueueSource {
  load(input: ProjectScope & { lane: ReviewLane }): Promise<ReviewQueue>;
  counts(input: ProjectScope): Promise<Record<ReviewLane, number>>;
}

export interface ReviewAnswer extends ProjectScope {
  target: ReviewTarget;
  decision: ReviewDecision;
}

/**
 * Where review answers go. Every answer becomes Quality gold data in the
 * real adapter; the fixture keeps answers in memory only.
 */
export interface ReviewAnswerSink {
  submit(answer: ReviewAnswer): Promise<{ accepted: true }>;
}

// ---- Add data (ingest) ---------------------------------------------------

/** File metadata; a browser `File` satisfies it. */
export interface IngestFile {
  name: string;
  size: number;
  type: string;
}

export type SampleScenario = 'compliance-finance';
export type SampleSize = 'small' | 'medium' | 'large';

export type IngestFileState = 'queued' | 'uploading' | 'added';

export interface IngestFileStatus {
  id: string;
  name: string;
  size: number;
  kind: DocumentKind;
  /** Unknown types are kept, hashed and flagged, never dropped. */
  flagged: boolean;
  state: IngestFileState;
  percent: number;
}

export interface IngestBatchStatus {
  batchId: string;
  source: 'upload' | 'sample';
  files: IngestFileStatus[];
  done: number;
  total: number;
  complete: boolean;
}

export interface IngestUploadPort {
  /** Most files accepted in one batch; larger drops use the ttr CLI. */
  readonly maxFilesPerBatch: number;
  start(
    input: ProjectScope & { files: readonly IngestFile[] }
  ): Promise<{ batchId: string }>;
  generateSample(
    input: ProjectScope & { scenario: SampleScenario; size: SampleSize }
  ): Promise<{ batchId: string }>;
  status(input: ProjectScope & { batchId: string }): Promise<IngestBatchStatus>;
}

// ---- Explore -------------------------------------------------------------

export interface ExploreSuggestion {
  id: string;
  question: string;
}

export interface ExploreHop {
  id: string;
  edgeId: string;
  status: 'checked' | 'likely';
  statement: string;
  source: { label: string; href: string | null };
}

export interface ExploreNode {
  id: string;
  label: string;
  onPath: boolean;
}

export interface RelatedFinding {
  id: string;
  title: string;
  detail: string;
  kind: 'similar' | 'pattern' | 'gap';
  /** The finding's own evidence, one entry per step of its path. */
  hops: ExploreHop[];
  nodes: ExploreNode[];
  links: ExploreAnswer['links'];
}

export interface ExploreAnswer {
  id: string;
  summary: string;
  hops: ExploreHop[];
  nodes: ExploreNode[];
  links: {
    from: string;
    to: string;
    status: 'checked' | 'likely' | 'context';
  }[];
  related: RelatedFinding[];
  saved: boolean;
}

export interface ExploreAnswerPort {
  suggestions(
    input: ProjectScope & { locale: ResearchLocale }
  ): Promise<ExploreSuggestion[]>;
  /** Null when the project has nothing that answers the question. */
  ask(
    input: ProjectScope & { question: string; locale: ResearchLocale }
  ): Promise<ExploreAnswer | null>;
  save(input: ProjectScope & { answerId: string }): Promise<{ saved: true }>;
}

/** Every port a Research screen may use. */
export interface ResearchPorts {
  /** `fixture` while the real adapters are pending; screens say so. */
  readonly source: 'fixture' | 'live';
  policy: ProjectPolicySource;
  reviewQueue: ReviewQueueSource;
  reviewAnswers: ReviewAnswerSink;
  ingest: IngestUploadPort;
  explore: ExploreAnswerPort;
}
