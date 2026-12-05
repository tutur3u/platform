import type {
  DataBoundary,
  Document,
  DocumentKind,
  GoldLabel,
  ModelAllowlistEntry,
  ModelDescriptor,
  ModelHost,
  ModelHostKind,
  ProjectPolicy,
  Review,
} from './domain';
import type { BlobStore, Clock, Identity, PageQuery, Store } from './ports';

const documentExtensions: Record<
  Exclude<DocumentKind, 'unknown'>,
  readonly string[]
> = {
  pdf: ['pdf'],
  image: [
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'tif',
    'tiff',
    'bmp',
    'heic',
    'svg',
  ],
  email: ['mbox', 'eml', 'msg'],
  office: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp'],
  csv: ['csv', 'tsv'],
  audio: ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'],
  archive: ['zip', 'tar', 'gz', 'tgz', '7z', 'rar'],
  text: ['txt', 'md', 'json', 'xml', 'html', 'log'],
};

const documentMimeTypes = new Map<string, DocumentKind>([
  ['application/pdf', 'pdf'],
  ['text/csv', 'csv'],
  ['text/tab-separated-values', 'csv'],
]);

export function documentKind(
  filename: string,
  mediaType: string
): DocumentKind {
  const extension = filename.includes('.')
    ? filename.split('.').at(-1)?.toLowerCase()
    : undefined;
  const mime = mediaType.toLowerCase().split(';', 1)[0]?.trim();
  const exactKind = documentMimeTypes.get(mime ?? '');
  if (exactKind) return exactKind;
  if (mime?.startsWith('image/')) return 'image';
  if (mime?.startsWith('audio/')) return 'audio';
  if (mime?.startsWith('message/')) return 'email';
  for (const [kind, extensions] of Object.entries(documentExtensions)) {
    if (extension && extensions.includes(extension))
      return kind as DocumentKind;
  }
  return mime?.startsWith('text/') ? 'text' : 'unknown';
}

export async function sha256(value: Uint8Array | string): Promise<string> {
  const input =
    typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const bytes =
    input.buffer instanceof ArrayBuffer
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  );
}

export function documentSourceRevision(document: Document): Promise<string> {
  return sha256(
    JSON.stringify([document.sha256, document.preparedBlobKey ?? null])
  );
}

export async function ingestDocument(
  input: Pick<Document, 'projectId' | 'name' | 'mediaType' | 'split'> & {
    bytes: Uint8Array;
  },
  dependencies: {
    store: Store;
    blobs: BlobStore;
    clock: Clock;
    identity: Identity;
  }
): Promise<Document> {
  const { bytes, ...metadata } = input;
  const hash = await sha256(bytes);
  const kind = documentKind(metadata.name, metadata.mediaType);
  const document: Document = {
    ...metadata,
    id: dependencies.identity.next(),
    sha256: hash,
    blobKey: `files/${hash}`,
    kind,
    flag: kind === 'unknown' ? 'unknown-type' : undefined,
    byteSize: bytes.byteLength,
    createdAt: dependencies.clock.now(),
  };
  await dependencies.blobs.put(
    document.projectId,
    document.blobKey,
    bytes,
    document.mediaType
  );
  await dependencies.store.insert('documents', [document]);
  return document;
}

const boundaryHostKinds: Record<DataBoundary, ModelHostKind> = {
  'cloudflare-test': 'gateway-routed-third-party',
  'our-machines': 'our-gpu-node',
  'client-machines': 'client-machines',
};

export function policyAllowsModelHost(
  policy: ProjectPolicy,
  modelId: string,
  hostId: string
): boolean {
  return (
    Array.isArray(policy.allowedModels) &&
    policy.allowedModels.some(
      (entry) =>
        entry?.modelId === modelId &&
        entry.host?.id === hostId &&
        entry.host.kind === boundaryHostKinds[policy.dataBoundary] &&
        typeof entry.host.displayName === 'string' &&
        entry.host.displayName.trim().length > 0
    )
  );
}

export function groupAllowlistByHost(
  policy: ProjectPolicy
): { host: ModelHost; models: ModelAllowlistEntry[] }[] {
  if (!Array.isArray(policy.allowedModels)) return [];
  const groups = new Map<
    string,
    { host: ModelHost; models: ModelAllowlistEntry[] }
  >();
  for (const entry of policy.allowedModels) {
    const key = JSON.stringify([entry.host.kind, entry.host.id]);
    const group = groups.get(key);
    if (group) group.models.push(entry);
    else groups.set(key, { host: entry.host, models: [entry] });
  }
  return [...groups.values()];
}

export function isModelAllowed(
  policy: ProjectPolicy,
  model: ModelDescriptor,
  boundary: DataBoundary,
  purpose: ModelDescriptor['purpose']
): boolean {
  return (
    policy.dataBoundary === boundary &&
    model.openness === 'open' &&
    model.purpose === purpose &&
    model.boundaries.includes(boundary) &&
    model.host.kind === boundaryHostKinds[boundary] &&
    policyAllowsModelHost(policy, model.id, model.host.id)
  );
}

export function isEmbedAllowed(policy: ProjectPolicy, appId: string): boolean {
  return (
    Array.isArray(policy.embedAllowedApps) &&
    policy.embedAllowedApps.includes(appId)
  );
}

export function goldFromReview(review: Review): GoldLabel {
  return {
    id: review.id,
    projectId: review.projectId,
    target: review.target,
    reviewerId: review.reviewerId,
    reviewId: review.id,
    decision: review.decision,
    modelId: review.modelId,
    promptVersion: review.promptVersion,
    createdAt: review.createdAt,
  };
}

/** Count distinct reviewers per item and retain each reviewer's most recent answer. */
export function goldOverlap(
  labels: readonly GoldLabel[]
): Map<string, GoldLabel[]> {
  const targets = new Map<string, Map<string, GoldLabel>>();
  for (const label of labels) {
    const key = JSON.stringify([
      label.projectId,
      label.target.kind,
      label.target.id,
    ]);
    const reviewers = targets.get(key) ?? new Map<string, GoldLabel>();
    targets.set(key, reviewers);
    const previous = reviewers.get(label.reviewerId);
    if (
      !previous ||
      previous.createdAt < label.createdAt ||
      (previous.createdAt === label.createdAt && previous.id < label.id)
    ) {
      reviewers.set(label.reviewerId, label);
    }
  }
  return new Map(
    [...targets.entries()]
      .filter(([, reviewers]) => reviewers.size > 1)
      .map(([key, reviewers]) => [key, [...reviewers.values()]])
  );
}

export function pageSize(query?: PageQuery): number {
  const limit = query?.limit ?? 50;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('Expected a page size between 1 and 100');
  }
  return limit;
}

export function immutableCollection(collection: string): boolean {
  return (
    collection === 'reviews' || collection === 'gold' || collection === 'audit'
  );
}
