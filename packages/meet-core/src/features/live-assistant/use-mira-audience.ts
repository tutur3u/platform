'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getMiraAudienceAttestation,
  type MiraAcceptorRole,
  type MiraAudienceAttestation,
  updateMiraAudienceAttestation,
} from '@tuturuuu/internal-api/workspace-configs';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';

export const MIRA_SETTINGS_TAB = 'mira';

type MiraAudience =
  | { kind: 'owner'; setting: MiraAudienceAttestation }
  | { kind: 'read-only' };

const audienceKey = (actorId: string | undefined, wsId: string | undefined) => [
  'meet-mira-audience',
  actorId,
  wsId,
];

function isRefusal(error: unknown) {
  return (
    !!error &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === 403
  );
}

export function useMiraAudience(wsId: string | undefined) {
  const actor = useWorkspaceActor();
  const query = useQuery({
    queryKey: audienceKey(actor?.actorId, wsId),
    enabled: !!actor && !!wsId,
    retry: false,
    queryFn: async (): Promise<MiraAudience> => {
      if (!actor || !wsId) return { kind: 'read-only' };
      actor.assertActive();
      // The settings server decides who may accept: the owner, a current
      // admin or verified staff, each in their own name.
      const setting = await getMiraAudienceAttestation(wsId).catch(
        (error: unknown) => {
          if (isRefusal(error)) return null;
          throw error;
        }
      );
      actor.assertActive();
      if (setting?.canEdit !== true) return { kind: 'read-only' };
      return { kind: 'owner', setting };
    },
  });
  const readOnly =
    !actor || query.data?.kind === 'read-only' || isRefusal(query.error);
  return {
    setting:
      !readOnly && !query.isError && query.data?.kind === 'owner'
        ? query.data.setting
        : undefined,
    readOnly,
    /** Confirmed workspace owner; false while the read is pending or failed. */
    owner:
      !readOnly &&
      !query.isError &&
      query.data?.kind === 'owner' &&
      (query.data.setting.editRole ?? 'owner') === 'owner',
    /**
     * May accept the workspace terms (owner, admin or staff); false while
     * the read is pending or failed.
     */
    canAccept: !readOnly && !query.isError && query.data?.kind === 'owner',
    role: (!readOnly && query.data?.kind === 'owner'
      ? (query.data.setting.editRole ?? 'owner')
      : null) as MiraAcceptorRole | null,
    failed: query.isError && !readOnly,
    retry: () => void query.refetch(),
  };
}

/**
 * Saves the owner-only Mira setting. `onFailed` receives a retry that repeats
 * the failed save; a 403 turns the setting read-only instead.
 */
export function useSetMiraAudience(
  wsId: string,
  onFailed: (retry: () => void) => void,
  /**
   * The server asked for the person's own confirmation (their role changed
   * since the setting loaded); the surface shows its confirm dialog.
   */
  onConfirmNeeded?: () => void
) {
  const actor = useWorkspaceActor();
  const client = useQueryClient();
  const key = audienceKey(actor?.actorId, wsId);
  const mutation = useMutation({
    scope: { id: JSON.stringify(key) },
    /**
     * `confirmedByCaller` is set only by a surface where the person just
     * confirmed the 18+ declaration themselves; the server requires it from
     * anyone but the owner.
     */
    mutationFn: async ({
      attested,
      confirmedByCaller = false,
    }: {
      attested: boolean;
      confirmedByCaller?: boolean;
    }) => {
      if (!actor || client.getQueryData<MiraAudience>(key)?.kind !== 'owner')
        throw new Error('Workspace owner permission required');
      actor.assertActive();
      const saved = await updateMiraAudienceAttestation(
        wsId,
        attested,
        undefined,
        { confirmedByCaller: attested && confirmedByCaller }
      );
      actor.assertActive();
      return saved;
    },
    onError: (error, change) => {
      if (!actor?.lifetime.active) return;
      if (
        change.attested &&
        !change.confirmedByCaller &&
        onConfirmNeeded &&
        error &&
        typeof error === 'object' &&
        'status' in error &&
        error.status === 400
      ) {
        onConfirmNeeded();
        return;
      }
      if (isRefusal(error)) {
        client.setQueryData<MiraAudience>(key, { kind: 'read-only' });
        return;
      }
      onFailed(() => {
        mutation.mutate(change);
      });
    },
    onSuccess: (setting) => {
      if (!actor?.lifetime.active) return;
      client.setQueryData<MiraAudience>(key, (): MiraAudience => ({
        kind: 'owner',
        setting,
      }));
      void client.invalidateQueries({ queryKey: ['mira-private-choice'] });
      void client.invalidateQueries({ queryKey: ['room-mira-consent'] });
      void client.invalidateQueries({
        queryKey: ['meet-ai', actor.actorId, wsId],
      });
    },
  });
  return mutation;
}
