/**
 * Provider failure classes and the bounded fallback loop shared by every AI
 * feature. A request moves to the next candidate only before any output
 * reaches the user and when the caller confirms retry eligibility, and
 * at most `maxCandidates` times (default 2), so one request never fans out
 * into unbounded provider spend.
 */
import {
  AI_BROKER_REFUSAL_HEADER,
  type AiProvider,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { AiFeatureKey } from './features';
import {
  type AiCredential,
  type AiCredentialRequest,
  type AiCredentialResult,
  type AiProviderRefusal,
  invalidateAiCredentialCache,
  resolveAiCredential,
} from './resolve';

export type AiProviderFailure =
  | 'rate_limited'
  | 'auth'
  | 'unavailable'
  | 'fatal';

function statusOf(value: unknown): number | undefined {
  if (value instanceof Response) return value.status;
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ['statusCode', 'status']) {
    const status = record[key];
    if (typeof status === 'number' && Number.isInteger(status)) return status;
  }
  return undefined;
}

function brokerRefusalOf(value: unknown) {
  if (value instanceof Response) {
    return value.headers.get(AI_BROKER_REFUSAL_HEADER);
  }
  const headers = (value as { responseHeaders?: unknown } | null)
    ?.responseHeaders;
  if (headers && typeof headers === 'object') {
    const refusal = (headers as Record<string, unknown>)[
      AI_BROKER_REFUSAL_HEADER
    ];
    return typeof refusal === 'string' ? refusal : null;
  }
  return null;
}

/** Unwraps AI SDK retry wrappers to the provider's own failure. */
function innermost(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 4; depth++) {
    const record = current as { lastError?: unknown; cause?: unknown } | null;
    if (record?.lastError !== undefined) current = record.lastError;
    else if (
      statusOf(current) === undefined &&
      record?.cause !== undefined &&
      record.cause !== current
    ) {
      current = record.cause;
    } else break;
  }
  return current;
}

/**
 * - `rate_limited`: 429 or a provider quota answer;
 * - `auth`: the key was refused (401, 403);
 * - `unavailable`: transport failure, timeout, 5xx, a model the provider no
 *   longer serves (404), or a credential that changed mid-request;
 * - `fatal`: everything else, including the caller's own cancellation and
 *   invalid requests, which another provider would refuse too.
 */
export function classifyAiProviderFailure(failure: unknown): AiProviderFailure {
  const value = innermost(failure);
  if ((value as { name?: unknown } | null)?.name === 'AbortError')
    return 'fatal';
  const refusal = brokerRefusalOf(value);
  if (refusal === 'key_changed' || refusal === 'provider_unavailable') {
    return 'unavailable';
  }
  if (refusal === 'forbidden' || refusal === 'invalid_request') return 'fatal';
  const status = statusOf(value);
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404 || status === 408 || status === 409) return 'unavailable';
  if (status !== undefined && status >= 500) return 'unavailable';
  if (status !== undefined) return 'fatal';
  if (value instanceof TypeError) return 'unavailable';
  const name = (value as { name?: unknown } | null)?.name;
  return name === 'TimeoutError' ? 'unavailable' : 'fatal';
}

export interface AiCandidate {
  provider: AiProvider;
  modelId: string;
}

export interface AiAttemptRecord {
  provider: AiProvider;
  modelId: string;
  source: AiCredential['source'] | null;
  keyRef: string | null;
  outcome: 'success' | AiProviderFailure | 'refused';
  refusal?: AiProviderRefusal;
}

export interface AiAttemptContext {
  candidate: AiCandidate;
  credential: AiCredential;
  /** Zero-based attempt number. */
  attempt: number;
  /** Append to the caller's request id so each attempt takes its own receipt. */
  idempotencySuffix: string;
}

export class AiFallbackExhaustedError extends Error {
  constructor(
    readonly attempts: AiAttemptRecord[],
    readonly refusal: AiProviderRefusal | undefined,
    readonly lastFailure: unknown
  ) {
    super('ai_provider_fallback_exhausted');
    this.name = 'AiFallbackExhaustedError';
  }
}

export interface AiFallbackOptions {
  feature: AiFeatureKey;
  payerWsId: string;
  userId?: string;
  /** Default 2. */
  maxCandidates?: number;
  /**
   * True once output reached the user. Pass `() => false` for buffered calls.
   */
  outputStarted: () => boolean;
  /** Confirm that this failure is safe to repeat, including billing. Defaults to false. */
  isRetryEligible?: (failure: unknown) => boolean;
  signal?: AbortSignal;
  resolve?: (request: AiCredentialRequest) => Promise<AiCredentialResult>;
  log?: (
    record: AiAttemptRecord & { feature: AiFeatureKey; attempt: number }
  ) => void;
}

function defaultLog(
  record: AiAttemptRecord & { feature: AiFeatureKey; attempt: number }
) {
  // Names and references only; never a key, prompt or provider message.
  const line = JSON.stringify({
    attempt: record.attempt,
    feature: record.feature,
    modelId: record.modelId,
    outcome: record.outcome,
    provider: record.provider,
    refusal: record.refusal?.code,
    source: record.source,
  });
  if (record.outcome === 'success') console.info('ai_provider_attempt', line);
  else console.warn('ai_provider_attempt', line);
}

export interface AiFallbackResult<T> {
  result: T;
  used: {
    provider: AiProvider;
    modelId: string;
    source: AiCredential['source'];
    keyRef: string;
    billing: AiCredential['billing'];
  };
  attempts: AiAttemptRecord[];
  /** The workspace's own key needs fixing, even though the request succeeded. */
  workspaceKeyIssue?: AiProviderRefusal;
}

export async function runWithAiFallback<T>(
  candidates: readonly AiCandidate[],
  options: AiFallbackOptions,
  attempt: (context: AiAttemptContext) => Promise<T>
): Promise<AiFallbackResult<T>> {
  const limit = Math.max(
    1,
    Math.min(options.maxCandidates ?? 2, candidates.length)
  );
  const resolve =
    options.resolve ?? ((request) => resolveAiCredential(request));
  const log = options.log ?? defaultLog;
  const attempts: AiAttemptRecord[] = [];
  let workspaceKeyIssue: AiProviderRefusal | undefined;
  let lastRefusal: AiProviderRefusal | undefined;
  let lastFailure: unknown;

  const record = (entry: AiAttemptRecord) => {
    attempts.push(entry);
    log({ ...entry, attempt: attempts.length - 1, feature: options.feature });
  };

  for (const candidate of candidates.slice(0, limit)) {
    options.signal?.throwIfAborted();
    const credential = await resolve({
      feature: options.feature,
      payerWsId: options.payerWsId,
      provider: candidate.provider,
      userId: options.userId,
    });
    if (!credential.ok) {
      lastRefusal = credential.refusal;
      if (credential.refusal.code === 'provider_key_invalid') {
        workspaceKeyIssue = credential.refusal;
      }
      record({
        ...candidate,
        keyRef: null,
        outcome: 'refused',
        refusal: credential.refusal,
        source: null,
      });
      continue;
    }
    workspaceKeyIssue ??= credential.workspaceKeyIssue;
    const index = attempts.length;
    try {
      const result = await attempt({
        attempt: index,
        candidate,
        credential,
        idempotencySuffix: `attempt-${index}`,
      });
      record({
        ...candidate,
        keyRef: credential.keyRef,
        outcome: 'success',
        source: credential.source,
      });
      return {
        attempts,
        result,
        used: {
          billing: credential.billing,
          keyRef: credential.keyRef,
          modelId: candidate.modelId,
          provider: candidate.provider,
          source: credential.source,
        },
        ...(workspaceKeyIssue ? { workspaceKeyIssue } : {}),
      };
    } catch (error) {
      const failure = classifyAiProviderFailure(error);
      record({
        ...candidate,
        keyRef: credential.keyRef,
        outcome: failure,
        source: credential.source,
      });
      if (failure === 'auth' && credential.source === 'workspace') {
        // The broker marked the key invalid; re-resolve without the cache.
        invalidateAiCredentialCache(options.payerWsId);
        workspaceKeyIssue = {
          code: 'provider_key_invalid',
          fix: 'fix_workspace_key',
          provider: candidate.provider,
        };
      }
      if (
        failure === 'fatal' ||
        options.outputStarted() ||
        options.signal?.aborted ||
        options.isRetryEligible?.(error) !== true
      ) {
        throw error;
      }
      lastFailure = error;
    }
  }
  throw new AiFallbackExhaustedError(
    attempts,
    workspaceKeyIssue ?? lastRefusal,
    lastFailure
  );
}
