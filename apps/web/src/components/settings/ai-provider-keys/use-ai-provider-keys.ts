'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listWorkspaceAiProviderKeys,
  revokeWorkspaceAiProviderKey,
  saveWorkspaceAiProviderKey,
  testWorkspaceAiProviderKey,
  updateWorkspaceAiProviderKeySettings,
  type WorkspaceAiKeyGroup,
  type WorkspaceAiProvider,
} from '@tuturuuu/internal-api/ai-provider-keys';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { useTranslations } from 'next-intl';

export const aiProviderKeysKey = (wsId: string) => [
  'workspace-ai-provider-keys',
  wsId,
];

export function useAiProviderKeys(wsId: string) {
  return useQuery({
    queryFn: () => listWorkspaceAiProviderKeys(wsId),
    queryKey: aiProviderKeysKey(wsId),
  });
}

/** Mutations never put a key in a query key, cache entry or retry. */
export function useAiProviderKeyMutations(wsId: string) {
  const cache = useQueryClient();
  const refresh = () =>
    cache.invalidateQueries({ queryKey: aiProviderKeysKey(wsId) });
  return {
    remove: useMutation({
      mutationFn: (provider: WorkspaceAiProvider) =>
        revokeWorkspaceAiProviderKey(wsId, provider),
      onSettled: refresh,
      retry: false,
    }),
    save: useMutation({
      // The typed key lives in the mutation variables; drop them as soon as
      // the mutation is unobserved.
      gcTime: 0,
      mutationFn: (input: { provider: WorkspaceAiProvider; apiKey: string }) =>
        saveWorkspaceAiProviderKey(wsId, input),
      onSettled: refresh,
      retry: false,
    }),
    settings: useMutation({
      mutationFn: (input: {
        provider: WorkspaceAiProvider;
        enabledGroups: WorkspaceAiKeyGroup[];
        allowPlatformFallback: boolean;
      }) =>
        updateWorkspaceAiProviderKeySettings(wsId, input.provider, {
          allowPlatformFallback: input.allowPlatformFallback,
          enabledGroups: input.enabledGroups,
        }),
      onSettled: refresh,
      retry: false,
    }),
    test: useMutation({
      mutationFn: (provider: WorkspaceAiProvider) =>
        testWorkspaceAiProviderKey(wsId, provider),
      onSettled: refresh,
      retry: false,
    }),
  };
}

const KNOWN_ERRORS = [
  'byok_unavailable',
  'key_rejected',
  'provider_unavailable',
  'rate_limited',
  'ai_provider_keys_forbidden',
] as const;

export function useAiProviderKeyErrorMessage() {
  const t = useTranslations('ai-provider-keys');
  return (error: Error | null) => {
    if (!error) return null;
    const code = error instanceof InternalApiError ? error.message : '';
    const known = KNOWN_ERRORS.find((value) => value === code);
    return known ? t(`errors.${known}`) : t('errors.generic');
  };
}
