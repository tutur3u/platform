import { getInternalApiClient, type InternalApiClientOptions } from './client';
import { parseLiveTokenError } from './live-eligibility';

export * from './live-eligibility';

export interface ExecuteLiveToolPayload {
  args: Record<string, unknown>;
  functionName: string;
  wsId: string;
}

export interface ExecuteLiveToolOptions extends InternalApiClientOptions {
  signal?: AbortSignal;
}

export interface ExecuteLiveToolResponse {
  result: Record<string, unknown>;
}

export type LiveMode = 'flash' | 'pro';

export type LiveCreditSource = 'personal' | 'workspace';

export interface GeminiLiveUsageSnapshot {
  inputAudioTokens: number;
  inputImageTokens: number;
  inputTextTokens: number;
  inputVideoTokens: number;
  outputAudioTokens: number;
  outputTextTokens: number;
  searchQueries: number;
  thinkingTokens: number;
}

export interface CreateLiveSessionPayload {
  timezone?: string;
  transport?: 'qa-relay-v1';
  mode?: LiveMode;
  creditSource: LiveCreditSource;
  creditWsId?: string;
  wsId: string;
}

export interface CreateLiveSessionResponse {
  expiresAt: string;
  relayBaseUrl?: string;
  liveSessionId: string;
  model: string;
  reservedCredits: number;
  scopeKey: string;
  token: string;
}

export interface ReportLiveUsagePayload {
  close?: boolean;
  liveSessionId: string;
  sequence: number;
  usage: GeminiLiveUsageSnapshot;
}

export interface ReportLiveUsageResponse {
  billedCredits: number;
  closed: boolean;
  providerCostUsd: number;
  remainingReservedCredits: number;
}

export async function executeLiveTool(
  payload: ExecuteLiveToolPayload,
  options: ExecuteLiveToolOptions = {}
) {
  const { signal, ...clientOptions } = options;
  const client = getInternalApiClient(clientOptions);

  return client.json<ExecuteLiveToolResponse>('/api/v1/live/tools/execute', {
    body: JSON.stringify(payload),
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
    },
    method: 'POST',
    signal,
  });
}

export async function createLiveSession(
  payload: CreateLiveSessionPayload,
  options: InternalApiClientOptions = {}
) {
  const client = getInternalApiClient(options);
  const response = await client.fetch('/api/v1/live/token', {
    body: JSON.stringify(payload),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
  // Blocked starts carry a stable reason the client maps to its own copy.
  if (!response.ok) throw await parseLiveTokenError(response);
  return (await response.json()) as CreateLiveSessionResponse;
}

export async function reportLiveUsage(
  payload: ReportLiveUsagePayload,
  options: InternalApiClientOptions & { keepalive?: boolean } = {}
) {
  const { keepalive, ...clientOptions } = options;
  const client = getInternalApiClient(clientOptions);
  return client.json<ReportLiveUsageResponse>('/api/v1/live/usage', {
    body: JSON.stringify(payload),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    keepalive,
    method: 'POST',
  });
}

export interface LiveSessionScope {
  wsId: string;
  scopeKey: string;
}

export async function readLiveSessionHandle(
  scope: LiveSessionScope,
  options: InternalApiClientOptions = {}
) {
  return getInternalApiClient(options).json<{ sessionHandle: string | null }>(
    '/api/v1/live/session',
    { query: { ...scope }, cache: 'no-store' }
  );
}

export async function storeLiveSessionHandle(
  scope: LiveSessionScope & { sessionHandle: string },
  options: InternalApiClientOptions = {}
) {
  return getInternalApiClient(options).json('/api/v1/live/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scope),
  });
}

export async function deleteLiveSessionHandle(
  scope: LiveSessionScope,
  options: InternalApiClientOptions = {}
) {
  return getInternalApiClient(options).json('/api/v1/live/session', {
    method: 'DELETE',
    query: { ...scope },
  });
}
