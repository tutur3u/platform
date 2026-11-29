import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from '../client';

/**
 * Root-workspace AI provider credentials. Responses carry metadata only: the
 * broker owns secret storage and verification, and every reader below copies
 * the documented fields so no other response field reaches a query cache.
 * Provider identifiers match the credential registry ABI.
 */
export const AI_PROVIDER_CREDENTIAL_PROVIDERS = [
  'google_ai_studio',
  'google_vertex',
  'openai',
  'anthropic',
] as const;

export type AiProviderCredentialProvider =
  (typeof AI_PROVIDER_CREDENTIAL_PROVIDERS)[number];

export const VERTEX_CREDENTIAL_LOCATIONS = [
  'global',
  'us-central1',
  'us-east4',
  'europe-west1',
  'europe-west4',
  'asia-northeast1',
] as const;

export type VertexCredentialLocation =
  (typeof VERTEX_CREDENTIAL_LOCATIONS)[number];

const STATUSES = ['pending', 'active', 'disabled'] as const;
export type AiProviderCredentialStatus = (typeof STATUSES)[number];

/** Normalized result of a mutation or provider verification attempt. */
export const AI_PROVIDER_CREDENTIAL_OUTCOMES = [
  'success',
  'rejected',
  'unavailable',
] as const;

export type AiProviderCredentialOutcome =
  | (typeof AI_PROVIDER_CREDENTIAL_OUTCOMES)[number]
  | 'unknown';

export const AI_PROVIDER_CREDENTIAL_OPERATIONS = [
  'create',
  'rename',
  'verify',
  'rotate',
  'set_default',
  'disable',
  'enable',
] as const;

export type AiProviderCredentialOperation =
  | (typeof AI_PROVIDER_CREDENTIAL_OPERATIONS)[number]
  | 'unknown';

export interface AiProviderCredentialSummary {
  createdAt: string;
  displayName: string;
  /** Epoch of the provider's default slot when this row was read. */
  epoch: number;
  id: string;
  isDefault: boolean;
  lastVerifiedAt: string | null;
  provider: AiProviderCredentialProvider;
  revision: number;
  rotatedAt: string | null;
  secretRevision: number;
  status: AiProviderCredentialStatus;
  updatedAt: string;
}

/**
 * A provider's default slot. A managed slot without a default stops platform
 * inference for that provider; an unmanaged slot still uses environment keys.
 * A managed slot can exist before any credential row is visible.
 */
export interface AiProviderCredentialSlot {
  defaultCredentialId: string | null;
  epoch: number;
  managed: boolean;
  provider: AiProviderCredentialProvider;
}

export interface AiProviderCredentialAuditEvent {
  actorUserId: string | null;
  id: string;
  occurredAt: string;
  operation: AiProviderCredentialOperation;
  outcome: AiProviderCredentialOutcome;
  providerEpoch: number | null;
  revision: number | null;
}

export interface AiProviderCredentialPage<T> {
  data: T[];
  nextCursor?: string;
}

export interface AiProviderCredentialListPage extends AiProviderCredentialPage<AiProviderCredentialSummary> {
  slots: AiProviderCredentialSlot[];
}

export type AiProviderCredentialInput =
  | { apiKey: string }
  | {
      location: VertexCredentialLocation;
      projectId: string;
      serviceAccount: Record<string, unknown>;
    };

export interface AiProviderCredentialMutationResult {
  epoch: number;
  outcome: AiProviderCredentialOutcome;
  replayed: boolean;
  revision: number;
  secretRevision: number;
}

export interface AiProviderCredentialRowGuard {
  expectedEpoch: number;
  expectedRevision: number;
}

export interface CreateAiProviderCredentialPayload {
  credential: AiProviderCredentialInput;
  displayName: string;
  expectedEpoch: number;
  provider: AiProviderCredentialProvider;
}

export interface RotateAiProviderCredentialPayload extends AiProviderCredentialRowGuard {
  credential: AiProviderCredentialInput;
  expectedSecretRevision: number;
}

export interface RenameAiProviderCredentialPayload extends AiProviderCredentialRowGuard {
  displayName: string;
}

export type AiProviderCredentialAction =
  | 'default'
  | 'disable'
  | 'enable'
  | 'verify';

const BASE_PATH = '/api/v1/infrastructure/ai/provider-credentials';

function credentialPath(id: string, suffix = '') {
  return `${BASE_PATH}/${encodePathSegment(id)}${suffix}`;
}

function oneOf<T extends string>(values: readonly T[], value: unknown) {
  return values.find((candidate) => candidate === value);
}

function toCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function toNullableString(value: unknown) {
  return typeof value === 'string' ? value : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function rows(value: unknown) {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function cursor(value: unknown) {
  return typeof value === 'string' && value ? value : undefined;
}

/** Rows with an unknown provider or status are dropped: no control could act on them. */
export function normalizeAiProviderCredentialSummary(
  value: unknown
): AiProviderCredentialSummary | null {
  const row = asRecord(value);
  const provider = oneOf(AI_PROVIDER_CREDENTIAL_PROVIDERS, row?.provider);
  const status = oneOf(STATUSES, row?.status);
  if (!row || !provider || !status || typeof row.id !== 'string') return null;
  return {
    createdAt: toNullableString(row.createdAt) ?? '',
    displayName: toNullableString(row.displayName) ?? '',
    epoch: toCount(row.epoch) ?? 0,
    id: row.id,
    isDefault: row.isDefault === true,
    lastVerifiedAt: toNullableString(row.lastVerifiedAt),
    provider,
    revision: toCount(row.revision) ?? 0,
    rotatedAt: toNullableString(row.rotatedAt),
    secretRevision: toCount(row.secretRevision) ?? 0,
    status,
    updatedAt: toNullableString(row.updatedAt) ?? '',
  };
}

export function normalizeAiProviderCredentialSlot(
  value: unknown
): AiProviderCredentialSlot | null {
  const row = asRecord(value);
  const provider = oneOf(AI_PROVIDER_CREDENTIAL_PROVIDERS, row?.provider);
  if (!row || !provider) return null;
  return {
    defaultCredentialId: toNullableString(row.defaultCredentialId),
    epoch: toCount(row.epoch) ?? 0,
    managed: row.managed === true,
    provider,
  };
}

/** Unrecognized operations and outcomes stay visible as `unknown`. */
export function normalizeAiProviderCredentialAuditEvent(
  value: unknown
): AiProviderCredentialAuditEvent | null {
  const row = asRecord(value);
  if (!row || typeof row.id !== 'string') return null;
  return {
    actorUserId: toNullableString(row.actorUserId),
    id: row.id,
    occurredAt: toNullableString(row.occurredAt) ?? '',
    operation:
      oneOf(AI_PROVIDER_CREDENTIAL_OPERATIONS, row.operation) ?? 'unknown',
    outcome: oneOf(AI_PROVIDER_CREDENTIAL_OUTCOMES, row.outcome) ?? 'unknown',
    providerEpoch: toCount(row.providerEpoch),
    revision: toCount(row.revision),
  };
}

export function normalizeAiProviderCredentialMutationResult(
  value: unknown
): AiProviderCredentialMutationResult {
  const row = asRecord(value) ?? {};
  return {
    epoch: toCount(row.epoch) ?? 0,
    outcome: oneOf(AI_PROVIDER_CREDENTIAL_OUTCOMES, row.outcome) ?? 'unknown',
    replayed: row.replayed === true,
    revision: toCount(row.revision) ?? 0,
    secretRevision: toCount(row.secretRevision) ?? 0,
  };
}

function compact<T>(values: (T | null)[]) {
  return values.filter((value): value is T => value !== null);
}

async function sendMutation(
  path: string,
  method: 'PATCH' | 'POST',
  idempotencyKey: string,
  body: object,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  const response = await client.json<{ data?: unknown }>(path, {
    body: JSON.stringify(body),
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    method,
  });
  return normalizeAiProviderCredentialMutationResult(response.data);
}

export async function listAiProviderCredentials(
  params: { cursor?: string } = {},
  options?: InternalApiClientOptions
): Promise<AiProviderCredentialListPage> {
  const client = getInternalApiClient(options);
  const response = await client.json<{
    data?: unknown;
    nextCursor?: unknown;
    slots?: unknown;
  }>(BASE_PATH, { cache: 'no-store', query: { cursor: params.cursor } });
  return {
    data: compact(
      rows(response.data).map(normalizeAiProviderCredentialSummary)
    ),
    nextCursor: cursor(response.nextCursor),
    slots: compact(rows(response.slots).map(normalizeAiProviderCredentialSlot)),
  };
}

export async function listAiProviderCredentialEvents(
  id: string,
  params: { cursor?: string } = {},
  options?: InternalApiClientOptions
): Promise<AiProviderCredentialPage<AiProviderCredentialAuditEvent>> {
  const client = getInternalApiClient(options);
  const response = await client.json<{ data?: unknown; nextCursor?: unknown }>(
    credentialPath(id, '/events'),
    { cache: 'no-store', query: { cursor: params.cursor } }
  );
  return {
    data: compact(
      rows(response.data).map(normalizeAiProviderCredentialAuditEvent)
    ),
    nextCursor: cursor(response.nextCursor),
  };
}

export function createAiProviderCredential(
  payload: CreateAiProviderCredentialPayload,
  idempotencyKey: string,
  options?: InternalApiClientOptions
) {
  return sendMutation(BASE_PATH, 'POST', idempotencyKey, payload, options);
}

export function renameAiProviderCredential(
  id: string,
  payload: RenameAiProviderCredentialPayload,
  idempotencyKey: string,
  options?: InternalApiClientOptions
) {
  return sendMutation(
    credentialPath(id),
    'PATCH',
    idempotencyKey,
    payload,
    options
  );
}

export function rotateAiProviderCredential(
  id: string,
  payload: RotateAiProviderCredentialPayload,
  idempotencyKey: string,
  options?: InternalApiClientOptions
) {
  return sendMutation(
    credentialPath(id, '/rotate'),
    'POST',
    idempotencyKey,
    payload,
    options
  );
}

export function runAiProviderCredentialAction(
  id: string,
  action: AiProviderCredentialAction,
  guard: AiProviderCredentialRowGuard,
  idempotencyKey: string,
  options?: InternalApiClientOptions
) {
  return sendMutation(
    credentialPath(id, `/${action}`),
    'POST',
    idempotencyKey,
    guard,
    options
  );
}
