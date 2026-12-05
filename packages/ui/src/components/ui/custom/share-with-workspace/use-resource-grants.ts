'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type CreateResourceGrantInput,
  createResourceGrant,
  listResourceGrantShareTargets,
  listResourceGrants,
  type ResourceGrantShareTargetResponse,
  type ResourceGrantType,
  resolveResourceGrantShareTarget,
  revokeResourceGrant,
  type UpdateResourceGrantInput,
  updateResourceGrant,
} from '@tuturuuu/internal-api/resource-grants';
import { useTranslations } from 'next-intl';
import { toast } from '../../sonner';
import { type ShareResource, shareGrantsView } from './share-grant-helpers';
import { resourceGrantErrorMessage } from './share-grant-labels';

export const resourceGrantsQueryKey = (wsId: string, resource: ShareResource) =>
  [
    'resource-grants',
    wsId,
    resource.resourceType,
    resource.resourceId,
  ] as const;

export const resourceGrantShareTargetsQueryKey = (
  wsId: string,
  resourceType: ResourceGrantType
) => ['resource-grants', 'share-targets', wsId, resourceType] as const;

/** Grants of one resource, reduced to a single view state. */
export function useResourceGrantsView(wsId: string, resource: ShareResource) {
  const query = useQuery({
    queryKey: resourceGrantsQueryKey(wsId, resource),
    queryFn: () => listResourceGrants(wsId, resource),
    retry: false,
  });
  return { view: shareGrantsView(query), refetch: query.refetch };
}

export function useShareTargets(
  wsId: string,
  resourceType: ResourceGrantType,
  enabled: boolean
) {
  return useQuery({
    queryKey: resourceGrantShareTargetsQueryKey(wsId, resourceType),
    queryFn: () => listResourceGrantShareTargets(wsId, resourceType),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/**
 * Looks up the display name of a pasted workspace ID before sharing. It is a
 * mutation because the sharer triggers it once per submit; nothing is cached.
 */
export function useResolveShareTarget(
  wsId: string,
  resourceType: ResourceGrantType
) {
  return useMutation<ResourceGrantShareTargetResponse, Error, string>({
    mutationFn: (granteeWsId) =>
      resolveResourceGrantShareTarget(wsId, resourceType, granteeWsId),
  });
}

/** Create, change and revoke mutations; each refreshes the grants list. */
export function useResourceGrantMutations(
  wsId: string,
  resource: ShareResource
) {
  const t = useTranslations('share-with-workspace');
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: resourceGrantsQueryKey(wsId, resource),
    });
  const onError = (error: unknown) => {
    toast.error(resourceGrantErrorMessage(t, error));
  };

  const create = useMutation({
    mutationFn: (
      input: Omit<CreateResourceGrantInput, 'resourceType' | 'resourceId'>
    ) => createResourceGrant(wsId, { ...resource, ...input }),
    onSuccess: () => toast.success(t('shared_toast')),
    onError,
    onSettled: invalidate,
  });

  const update = useMutation({
    mutationFn: ({
      grantId,
      input,
    }: {
      grantId: string;
      input: UpdateResourceGrantInput;
    }) => updateResourceGrant(wsId, grantId, input),
    onSuccess: () => toast.success(t('updated_toast')),
    onError,
    onSettled: invalidate,
  });

  const revoke = useMutation({
    mutationFn: (grantId: string) => revokeResourceGrant(wsId, grantId),
    onSuccess: () => toast.success(t('revoked_toast')),
    onError,
    onSettled: invalidate,
  });

  return { create, update, revoke };
}

export type ResourceGrantMutations = ReturnType<
  typeof useResourceGrantMutations
>;
