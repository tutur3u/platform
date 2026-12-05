import {
  researchInputLimits,
  sha256,
  type BlobStore,
  type Clock,
  type DatasetSplit,
  type Document,
  type Identity,
  type SourcePage,
  type Store,
} from '@tuturuuu/research-core';
import { readers } from './readers';
import type { BoundedRecognizer } from './recognizer';
import { sniff } from './sniff';
import {
  defaultIngestLimits,
  IngestLimitError,
  readerVersion,
  type DetectedType,
  type IngestLimits,
  type NormalizedPage,
  type ReaderOutput,
  type SourceSegment,
} from './types';

export interface IngestDependencies {
  store: Store;
  blobs: BlobStore;
  clock: Clock;
  identity: Identity;
  /** Absent or null: model-backed steps stay pending and the document is still stored. */
  recognizer?: BoundedRecognizer | null;
}

export interface IngestOptions {
  limits?: Partial<IngestLimits>;
  /** Split for the root file and everything inside it. */
  split?: DatasetSplit;
  actorId?: string;
}

export type IngestStatus =
  | 'read'
  | 'partial'
  | 'needs-model'
  | 'unknown-type'
  | 'unreadable'
  | 'rejected';

export interface IngestedFile {
  path: string;
  status: IngestStatus;
  sha256: string;
  byteSize: number;
  detected?: DetectedType;
  documentId?: string;
  flag?: Document['flag'];
  pages: number;
  segments: number;
  truncated: boolean;
  warnings: string[];
  blobKey?: string;
  preparedBlobKey?: string;
  normalizedBlobKey?: string;
  /** Original member name when it was unsafe (absolute, drive-relative or `..`). */
  unsafeName?: string;
  children: IngestedFile[];
}

export interface NormalizedArtifact {
  version: string;
  documentId: string;
  path: string;
  sha256: string;
  detected: DetectedType;
  pages: NormalizedPage[];
  segments: SourceSegment[];
  warnings: string[];
  truncated: boolean;
}

interface RunState {
  files: number;
  bytes: number;
  limits: IngestLimits;
}

const encoder = new TextEncoder();

function errorWarning(error: unknown): string {
  if (error instanceof IngestLimitError) return `limit:${error.limit}`;
  const message = error instanceof Error ? error.message : 'reader failed';
  return `reader-error:${message.replace(/\s+/g, ' ').slice(0, 160)}`;
}

/** Selects the pipeline input within research-core limits; page numbers keep matching the spans. */
export function preparePipelinePages(pages: readonly NormalizedPage[]): {
  pages: SourcePage[];
  truncated: boolean;
} {
  const selected: SourcePage[] = [];
  let units = 0;
  let truncated = false;
  for (const page of pages) {
    if (page.text.trim() === '') continue;
    if (
      selected.length >= researchInputLimits.pages ||
      units >= researchInputLimits.textUnits
    ) {
      truncated = true;
      break;
    }
    const room = researchInputLimits.textUnits - units;
    const text = page.text.length > room ? page.text.slice(0, room) : page.text;
    if (text.length < page.text.length) truncated = true;
    selected.push({ page: page.page, text });
    units += text.length;
  }
  return { pages: selected, truncated };
}

function statusOf(output: ReaderOutput): IngestStatus {
  if (output.pages.some((page) => page.status === 'model-pending'))
    return 'needs-model';
  if (
    output.truncated ||
    output.pages.some((page) => page.status === 'model-failed') ||
    output.warnings.some(
      (warning) =>
        warning === 'lossy-text-fallback' || warning === 'members-skipped'
    )
  )
    return 'partial';
  return 'read';
}

async function putJson(
  blobs: BlobStore,
  projectId: string,
  key: string,
  value: unknown
): Promise<void> {
  await blobs.put(
    projectId,
    key,
    encoder.encode(JSON.stringify(value)),
    'application/json'
  );
}

async function ingestOne(
  projectId: string,
  path: string,
  bytes: Uint8Array,
  depth: number,
  run: RunState,
  deps: IngestDependencies,
  options: IngestOptions,
  unsafeName?: string
): Promise<IngestedFile> {
  const hash = await sha256(bytes);
  const base = {
    path,
    sha256: hash,
    byteSize: bytes.length,
    pages: 0,
    segments: 0,
    truncated: false,
    children: [],
    ...(unsafeName ? { unsafeName } : {}),
  };
  const limit =
    bytes.length > run.limits.maxFileBytes
      ? 'maxFileBytes'
      : run.files >= run.limits.maxRunFiles
        ? 'maxRunFiles'
        : run.bytes + bytes.length > run.limits.maxRunBytes
          ? 'maxRunBytes'
          : depth > run.limits.maxDepth
            ? 'maxDepth'
            : null;
  if (limit)
    return { ...base, status: 'rejected', warnings: [`limit:${limit}`] };
  run.files++;
  run.bytes += bytes.length;

  const detected = sniff(bytes, path);
  const blobKey = `files/${hash}`;
  await deps.blobs.put(projectId, blobKey, bytes, detected.mediaType);
  const documentId = deps.identity.next();
  const reader = readers[detected.format];
  let output: ReaderOutput | null = null;
  const warnings: string[] = unsafeName ? ['unsafe-member-name'] : [];
  if (reader) {
    try {
      output = await reader(bytes, {
        fileId: documentId,
        name: path,
        detected,
        limits: run.limits,
        recognizer: deps.recognizer ?? undefined,
      });
    } catch (error) {
      warnings.push(errorWarning(error));
    }
  }
  const status: IngestStatus = !reader
    ? 'unknown-type'
    : output
      ? statusOf(output)
      : 'unreadable';
  const flag: Document['flag'] =
    status === 'unknown-type'
      ? 'unknown-type'
      : status === 'unreadable'
        ? 'unreadable'
        : undefined;

  let preparedBlobKey: string | undefined;
  let normalizedBlobKey: string | undefined;
  if (output) {
    warnings.push(...output.warnings);
    normalizedBlobKey = `normalized/${documentId}/${readerVersion}.json`;
    const artifact: NormalizedArtifact = {
      version: readerVersion,
      documentId,
      path,
      sha256: hash,
      detected,
      pages: output.pages,
      segments: output.segments,
      warnings,
      truncated: output.truncated,
    };
    await putJson(deps.blobs, projectId, normalizedBlobKey, artifact);
    const prepared = preparePipelinePages(output.pages);
    if (prepared.pages.length > 0) {
      const json = JSON.stringify(prepared.pages);
      preparedBlobKey = `prepared/${await sha256(json)}.json`;
      await deps.blobs.put(
        projectId,
        preparedBlobKey,
        encoder.encode(json),
        'application/json'
      );
      if (prepared.truncated) warnings.push('pipeline-input-truncated');
    }
  }

  const document: Document = {
    id: documentId,
    projectId,
    name: path,
    sha256: hash,
    mediaType: detected.mediaType,
    kind: detected.kind,
    byteSize: bytes.length,
    blobKey,
    createdAt: deps.clock.now(),
    ...(preparedBlobKey ? { preparedBlobKey } : {}),
    ...(options.split ? { split: options.split } : {}),
    ...(flag ? { flag } : {}),
  };
  await deps.store.insert('documents', [document]);

  const children: IngestedFile[] = [];
  for (const child of output?.children ?? []) {
    children.push(
      await ingestOne(
        projectId,
        `${path}!/${child.name}`,
        child.bytes,
        depth + 1,
        run,
        deps,
        options,
        child.unsafeName
      )
    );
  }
  return {
    ...base,
    status,
    detected,
    documentId,
    ...(flag ? { flag } : {}),
    pages: output?.pages.length ?? 0,
    segments: output?.segments.length ?? 0,
    truncated: output?.truncated ?? false,
    warnings,
    blobKey,
    ...(preparedBlobKey ? { preparedBlobKey } : {}),
    ...(normalizedBlobKey ? { normalizedBlobKey } : {}),
    children,
  };
}

/** One ingest run: shared file, byte and model budgets across every root file and its members. */
export class IngestRun {
  private readonly state: RunState;

  constructor(
    private readonly deps: IngestDependencies,
    private readonly options: Omit<IngestOptions, 'split'> = {}
  ) {
    this.state = {
      files: 0,
      bytes: 0,
      limits: { ...defaultIngestLimits, ...options.limits },
    };
  }

  get usage(): { files: number; bytes: number; modelCalls: number } {
    return {
      files: this.state.files,
      bytes: this.state.bytes,
      modelCalls: this.deps.recognizer?.callsUsed ?? 0,
    };
  }

  async ingest(input: {
    projectId: string;
    name: string;
    bytes: Uint8Array;
    split?: DatasetSplit;
  }): Promise<IngestedFile> {
    const result = await ingestOne(
      input.projectId,
      input.name,
      input.bytes,
      0,
      this.state,
      this.deps,
      { ...this.options, split: input.split }
    );
    if (result.documentId) {
      await this.deps.store.insert('audit', [
        {
          id: this.deps.identity.next(),
          projectId: input.projectId,
          actorId: this.options.actorId ?? 'research-ingest',
          action: 'document.ingested',
          subjectId: result.documentId,
          createdAt: this.deps.clock.now(),
        },
      ]);
    }
    return result;
  }
}

export async function ingestFile(
  input: {
    projectId: string;
    name: string;
    bytes: Uint8Array;
    split?: DatasetSplit;
  },
  deps: IngestDependencies,
  options: Omit<IngestOptions, 'split'> = {}
): Promise<IngestedFile> {
  return new IngestRun(deps, options).ingest(input);
}

export function flattenIngested(
  results: readonly IngestedFile[]
): IngestedFile[] {
  const out: IngestedFile[] = [];
  const visit = (file: IngestedFile) => {
    out.push(file);
    file.children.forEach(visit);
  };
  results.forEach(visit);
  return out;
}

export function summarizeIngest(
  results: readonly IngestedFile[]
): Record<IngestStatus, number> & { files: number; stored: number } {
  const summary = {
    read: 0,
    partial: 0,
    'needs-model': 0,
    'unknown-type': 0,
    unreadable: 0,
    rejected: 0,
    files: 0,
    stored: 0,
  };
  for (const file of flattenIngested(results)) {
    summary[file.status]++;
    summary.files++;
    if (file.documentId) summary.stored++;
  }
  return summary;
}
