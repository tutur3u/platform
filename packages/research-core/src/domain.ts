export type DataBoundary =
  | 'cloudflare-test'
  | 'our-machines'
  | 'client-machines';

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  enabled: boolean;
  createdAt: number;
}

export interface ProjectPolicy {
  projectId: string;
  dataBoundary: DataBoundary;
  allowedModels: readonly ModelAllowlistEntry[];
  embedAllowedApps: readonly string[];
}

export type ModelHostKind =
  | 'our-gpu-node'
  | 'gateway-routed-third-party'
  | 'client-machines';

export interface ModelHost {
  id: string;
  displayName: string;
  kind: ModelHostKind;
}

export interface ModelAllowlistEntry {
  modelId: string;
  host: ModelHost;
}

export interface ModelDescriptor {
  id: string;
  host: ModelHost;
  /** `ocr` reads page images; `transcribe` reads audio. Both need explicit allowlist entries. */
  purpose: 'extract' | 'embed' | 'transcribe' | 'ocr';
  openness: 'open' | 'closed';
  boundaries: readonly DataBoundary[];
}

export type DatasetSplit = 'train' | 'dev' | 'held-out';
export type DocumentKind =
  | 'pdf'
  | 'image'
  | 'email'
  | 'office'
  | 'csv'
  | 'audio'
  | 'archive'
  | 'text'
  | 'unknown';

export interface Document {
  id: string;
  projectId: string;
  name: string;
  sha256: string;
  mediaType: string;
  kind: DocumentKind;
  byteSize: number;
  blobKey: string;
  preparedBlobKey?: string;
  split?: DatasetSplit;
  /** Retained files the pipeline must not read: unknown formats, or recognized formats whose reader failed. */
  flag?: 'unknown-type' | 'unreadable';
  createdAt: number;
}

export interface SourcePage {
  /** One-based page number in the normalized artifact. */
  page: number;
  text: string;
}

export interface SourceSpan {
  fileId: string;
  page: number;
  /** Zero-based, inclusive UTF-16 offset into SourcePage.text. */
  start: number;
  /** Exclusive UTF-16 offset into SourcePage.text. */
  end: number;
  /** Optional OCR bounding box in page-relative coordinates (0–1). */
  bbox?: { x: number; y: number; w: number; h: number };
}

export type ReviewStatus =
  | 'pending'
  | 'correct'
  | 'wrong'
  | 'unsure'
  | 'corrected';

export interface Fact {
  id: string;
  projectId: string;
  documentId: string;
  claim: string;
  spans: readonly SourceSpan[];
  confidence: number;
  modelId: string;
  promptVersion: string;
  reviewStatus: ReviewStatus;
  entityIds: readonly string[];
}

export interface Entity {
  id: string;
  projectId: string;
  name: string;
  kind: string;
}

export interface Edge {
  id: string;
  projectId: string;
  fromEntityId: string;
  toEntityId: string;
  relation: string;
  factIds: readonly string[];
  spans: readonly SourceSpan[];
  confidence: number;
  modelId: string;
  promptVersion: string;
  reviewStatus: ReviewStatus;
}

export type ReviewTarget = { kind: 'fact' | 'edge'; id: string };

export type ReviewDecision =
  | { status: 'correct' | 'wrong' | 'unsure' }
  | { status: 'corrected'; correctedValue: string };

export interface Review {
  id: string;
  projectId: string;
  target: ReviewTarget;
  reviewerId: string;
  decision: ReviewDecision;
  modelId: string;
  promptVersion: string;
  createdAt: number;
}

export type ReviewSubmission = Omit<Review, 'modelId' | 'promptVersion'>;

export interface GoldLabel {
  id: string;
  projectId: string;
  target: ReviewTarget;
  reviewerId: string;
  reviewId: string;
  decision: ReviewDecision;
  modelId: string;
  promptVersion: string;
  createdAt: number;
}

export interface AuditEvent {
  id: string;
  projectId: string;
  actorId: string;
  action: string;
  subjectId?: string;
  createdAt: number;
}
