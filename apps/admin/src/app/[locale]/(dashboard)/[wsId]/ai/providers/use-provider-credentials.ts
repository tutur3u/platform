'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  type AiProviderCredentialAction,
  type AiProviderCredentialListPage,
  type AiProviderCredentialPage,
  type AiProviderCredentialAuditEvent,
  type AiProviderCredentialMutationResult,
  type AiProviderCredentialSummary,
  listAiProviderCredentialEvents,
  listAiProviderCredentials,
  runAiProviderCredentialAction,
} from '@tuturuuu/internal-api/infrastructure';
import { useRef } from 'react';
import { newIdempotencyKey } from './credential-draft';

export const PROVIDER_CREDENTIALS_KEY = [
  'infrastructure',
  'ai-provider-credentials',
] as const;

const LIST_KEY = [...PROVIDER_CREDENTIALS_KEY, 'list'] as const;

function eventsKey(id: string) {
  return [...PROVIDER_CREDENTIALS_KEY, 'events', id] as const;
}

export type CredentialErrorKind =
  | 'conflict'
  | 'forbidden'
  | 'generic'
  | 'invalid'
  | 'rate_limited'
  | 'unavailable';

/** Feedback for a request that failed or completed without success. */
export type CredentialFeedbackKind =
  | CredentialErrorKind
  | 'rejected'
  | 'unknown_outcome';

export function getCredentialErrorKind(error: unknown): CredentialErrorKind {
  if (!(error instanceof InternalApiError)) return 'generic';
  if (error.status === 409 || error.status === 412) return 'conflict';
  if (error.status === 401 || error.status === 403) return 'forbidden';
  if (error.status === 400 || error.status === 422) return 'invalid';
  if (error.status === 429) return 'rate_limited';
  if (error.status === 502 || error.status === 503 || error.status === 504) {
    return 'unavailable';
  }
  return 'generic';
}

/**
 * A completed request can still report that the provider rejected the
 * credential or could not be reached; only `success` counts as applied.
 */
export function getOutcomeFeedbackKind(
  result: AiProviderCredentialMutationResult
): 'rejected' | 'unavailable' | 'unknown_outcome' | null {
  switch (result.outcome) {
    case 'success':
      return null;
    case 'rejected':
      return 'rejected';
    case 'unavailable':
      return 'unavailable';
    default:
      return 'unknown_outcome';
  }
}

export function useProviderCredentialList() {
  return useInfiniteQuery({
    getNextPageParam: (page: AiProviderCredentialListPage) => page.nextCursor,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      listAiProviderCredentials({ cursor: pageParam }),
    queryKey: LIST_KEY,
    staleTime: 10_000,
  });
}

export function useProviderCredentialEvents(id: string | null) {
  return useInfiniteQuery({
    enabled: id !== null,
    getNextPageParam: (
      page: AiProviderCredentialPage<AiProviderCredentialAuditEvent>
    ) => page.nextCursor,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      listAiProviderCredentialEvents(id ?? '', { cursor: pageParam }),
    queryKey: eventsKey(id ?? ''),
  });
}

/** Refreshes the summary (and audit trail) after a mutation settles. */
export function useInvalidateProviderCredentials() {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: PROVIDER_CREDENTIALS_KEY });
}

export interface RowActionVariables {
  action: AiProviderCredentialAction;
  credential: AiProviderCredentialSummary;
  idempotencyKey: string;
}

export function useProviderCredentialRowAction({
  onError,
  onSuccess,
}: {
  onError: (error: unknown, variables: RowActionVariables) => void;
  onSuccess: (
    result: AiProviderCredentialMutationResult,
    variables: RowActionVariables
  ) => void;
}) {
  const invalidate = useInvalidateProviderCredentials();
  const mutation = useMutation({
    mutationFn: ({ action, credential, idempotencyKey }: RowActionVariables) =>
      runAiProviderCredentialAction(
        credential.id,
        action,
        {
          expectedEpoch: credential.epoch,
          expectedRevision: credential.revision,
        },
        idempotencyKey
      ),
    onError,
    onSettled: () => invalidate(),
    onSuccess,
  });

  return {
    pendingId: mutation.isPending ? mutation.variables?.credential.id : null,
    run: (
      credential: AiProviderCredentialSummary,
      action: AiProviderCredentialAction
    ) =>
      mutation.mutate({
        action,
        credential,
        idempotencyKey: newIdempotencyKey(),
      }),
  };
}

/**
 * Submits a payload that carries a credential. The payload stays out of the
 * mutation cache: variables hold only the idempotency key, the payload is
 * handed over through a ref that the request consumes, and the mutation is
 * collected as soon as it settles.
 */
export function useSecretMutation<TPayload>({
  onError,
  onSuccess,
  run,
}: {
  onError: (error: unknown) => void;
  onSuccess: (result: AiProviderCredentialMutationResult) => void;
  run: (
    payload: TPayload,
    idempotencyKey: string
  ) => Promise<AiProviderCredentialMutationResult>;
}) {
  const pending = useRef<TPayload | null>(null);
  const invalidate = useInvalidateProviderCredentials();
  const mutation = useMutation({
    gcTime: 0,
    mutationFn: ({ idempotencyKey }: { idempotencyKey: string }) => {
      const payload = pending.current;
      pending.current = null;
      if (payload === null) {
        return Promise.reject(new Error('Credential payload missing'));
      }
      return run(payload, idempotencyKey);
    },
    onError,
    onSettled: () => invalidate(),
    onSuccess,
  });

  return {
    isPending: mutation.isPending,
    submit: (payload: TPayload) => {
      pending.current = payload;
      mutation.mutate({ idempotencyKey: newIdempotencyKey() });
    },
  };
}
