'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getUserConfig, updateUserConfig } from '@tuturuuu/internal-api/users';

/**
 * Hook to fetch and manage a user config value.
 * Uses TanStack Query for caching and optimistic updates.
 *
 * @param configId - The configuration key to fetch
 * @param defaultValue - Default value if config doesn't exist
 * @returns Query result with the config value
 */
export function useUserConfig(
  configId: string,
  defaultValue: string = '',
  options?: {
    enabled?: boolean;
    refetchOnWindowFocus?: boolean;
    retry?: boolean;
    staleTime?: number;
  }
) {
  return useQuery({
    queryKey: ['user-config', configId],
    queryFn: async () => {
      const data = await getUserConfig(configId);
      return (data.value as string) ?? defaultValue;
    },
    enabled: options?.enabled !== false && Boolean(configId),
    staleTime: options?.staleTime ?? 5 * 60 * 1000, // 5 minutes
    ...(options?.refetchOnWindowFocus === undefined
      ? {}
      : { refetchOnWindowFocus: options.refetchOnWindowFocus }),
    ...(options?.retry === undefined ? {} : { retry: options.retry }),
  });
}

/**
 * Hook to update a user config value.
 * Uses optimistic updates for immediate UI feedback.
 *
 * @returns Mutation function and state
 */
export function useUpdateUserConfig() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      configId,
      value,
    }: {
      configId: string;
      value: string;
    }) => {
      return updateUserConfig(configId, value);
    },
    onMutate: async ({ configId, value }) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: ['user-config', configId] });

      // Snapshot previous value
      const previousValue = queryClient.getQueryData(['user-config', configId]);

      // Optimistically update
      queryClient.setQueryData(['user-config', configId], value);

      return { previousValue, configId };
    },
    onError: (_error, _variables, context) => {
      if (!context) return;
      const queryKey = ['user-config', context.configId];
      if (context.previousValue !== undefined) {
        queryClient.setQueryData(queryKey, context.previousValue);
        return;
      }
      // Nothing was cached (the read failed too): drop the optimistic value
      // so the control falls back to its default instead of showing a save
      // that never happened.
      void queryClient.resetQueries({ queryKey, exact: true });
    },
    onSettled: (_data, _error, variables) => {
      // Invalidate to refetch
      queryClient.invalidateQueries({
        queryKey: ['user-config', variables.configId],
      });
    },
  });
}

/**
 * Convenience hook for boolean user configs.
 * Parses "true"/"false" strings to boolean values.
 *
 * @param configId - The configuration key
 * @param defaultValue - Default boolean value (defaults to false)
 * @returns Object with boolean value and toggle function
 */
export function useUserBooleanConfig(
  configId: string,
  defaultValue: boolean = false,
  options?: { enabled?: boolean; parse?: (raw: string) => boolean }
) {
  const { data: rawValue, isLoading } = useUserConfig(
    configId,
    defaultValue ? 'true' : 'false',
    { enabled: options?.enabled }
  );
  const updateConfig = useUpdateUserConfig();

  // Unset reads as '' or the default; the configs route deletes '' on write,
  // and other readers of the same cache entry may default to ''.
  const value =
    rawValue === undefined || rawValue === ''
      ? defaultValue
      : (options?.parse?.(rawValue) ?? rawValue === 'true');

  const setValue = (newValue: boolean) => {
    updateConfig.mutate({ configId, value: newValue ? 'true' : 'false' });
  };

  const toggle = () => {
    setValue(!value);
  };

  return {
    value,
    setValue,
    toggle,
    isLoading,
    isPending: updateConfig.isPending,
  };
}
