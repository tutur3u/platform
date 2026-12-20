'use client';

import {
  hashKey,
  type QueryClient,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  getCurrentUserHiddenWorkspaces,
  updateCurrentUserHiddenWorkspace,
} from '@tuturuuu/internal-api/users';
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

const controls = new WeakMap<
  QueryClient,
  Map<string, { revision: number; pending: Set<string> }>
>();
function ownerControl(client: QueryClient, actorId: string) {
  let actors = controls.get(client);
  if (!actors) {
    actors = new Map();
    controls.set(client, actors);
  }
  let control = actors.get(actorId);
  if (!control) {
    control = { revision: 0, pending: new Set() };
    actors.set(actorId, control);
  }
  return control;
}

/** Account denials (401/403/409) are final; the fetch layer retries rate limits. */
const NON_RETRYABLE_STATUSES = new Set([401, 403, 409, 429]);

type ActorScope = {
  actorId: string;
  lifetime: { active: boolean };
  assertActive: () => void;
};
const ActorContext = createContext<ActorScope | null>(null);

type OnboardingQueueTask = {
  run: () => Promise<void>;
};

export type OnboardingActorCoordination = {
  draining: boolean;
  inFlightMutations: number;
  mutationEpoch: number;
  pendingSettlement: Promise<void> | null;
  queue: OnboardingQueueTask[];
  replaySeq: number;
};

const onboardingCoordination = new WeakMap<
  ActorScope,
  OnboardingActorCoordination
>();

const uncertainOnboardingActors = new WeakMap<QueryClient, Set<string>>();

export function markOnboardingActorUncertain(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
) {
  let hashes = uncertainOnboardingActors.get(queryClient);
  if (!hashes) {
    hashes = new Set();
    uncertainOnboardingActors.set(queryClient, hashes);
  }
  hashes.add(hashKey(queryKey));
}

export function isOnboardingActorUncertain(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): boolean {
  return (
    uncertainOnboardingActors.get(queryClient)?.has(hashKey(queryKey)) ?? false
  );
}

export function clearOnboardingActorUncertain(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
) {
  uncertainOnboardingActors.get(queryClient)?.delete(hashKey(queryKey));
}

export function connectedOnboardingProgressQueryKey(actorId?: string | null) {
  return ['connected-onboarding', actorId ?? null] as const;
}

export function isWorkspaceActorActive(
  actor: ActorScope | null | undefined
): actor is ActorScope {
  if (!actor) return false;
  try {
    actor.assertActive();
    return true;
  } catch {
    return false;
  }
}

export function getOnboardingActorCoordination(
  actor: ActorScope
): OnboardingActorCoordination {
  let state = onboardingCoordination.get(actor);
  if (!state) {
    state = {
      draining: false,
      inFlightMutations: 0,
      mutationEpoch: 0,
      pendingSettlement: null,
      queue: [],
      replaySeq: 0,
    };
    onboardingCoordination.set(actor, state);
  }
  return state;
}

export function advanceOnboardingReplaySeq(actor: ActorScope): number {
  const state = getOnboardingActorCoordination(actor);
  state.replaySeq += 1;
  return state.replaySeq;
}

export function enqueueActorOnboardingTask(
  actor: ActorScope,
  run: () => Promise<void>
): Promise<void> {
  const coord = getOnboardingActorCoordination(actor);
  return new Promise<void>((resolve, reject) => {
    coord.queue.push({
      run: async () => {
        try {
          if (!isWorkspaceActorActive(actor)) {
            resolve();
            return;
          }
          await run();
        } catch (error) {
          reject(error);
          return;
        }
        resolve();
      },
    });
    if (coord.draining) return;
    coord.draining = true;

    const drainNext = (): void => {
      const next = coord.queue.shift();
      if (!next) {
        coord.draining = false;
        return;
      }
      const task = next.run().catch(() => undefined);
      void task.finally(drainNext);
    };

    drainNext();
  });
}

/** Feed only a server-verified actor; preferences never become membership data. */
export function WorkspaceVisibilityProvider({
  actorId,
  children,
}: {
  actorId: string;
  children: ReactNode;
}) {
  const parent = useContext(ActorContext);
  const current = useRef(actorId);
  current.current = actorId;
  const scope = useMemo(() => {
    if (parent?.actorId === actorId) return parent;
    const lifetime = { active: true };
    return {
      actorId,
      lifetime,
      assertActive() {
        parent?.assertActive();
        if (
          !lifetime.active ||
          current.current !== actorId ||
          (parent && parent.actorId !== actorId)
        ) {
          throw new Error('Workspace account changed');
        }
      },
    };
  }, [actorId, parent]);
  const client = useQueryClient();
  useEffect(() => {
    if (scope === parent) return;
    scope.lifetime.active = true;
    return () => {
      scope.lifetime.active = false;
      controls.get(client)?.delete(scope.actorId);
      // A private cache is never retained across logout/account replacement.
      client.removeQueries({ queryKey: ['workspace-hidden', scope.actorId] });
      client.removeQueries({ queryKey: ['workspace-ui-list', scope.actorId] });
      client.removeQueries({ queryKey: ['user-workspaces', scope.actorId] });
      client.removeQueries({ queryKey: ['all-user-boards', scope.actorId] });
      client.removeQueries({ queryKey: ['chat-workspaces', scope.actorId] });
      client.removeQueries({ queryKey: ['task-source-boards', scope.actorId] });
      client.removeQueries({ queryKey: ['workspace-user', scope.actorId] });
      client.removeQueries({
        queryKey: ['workspace-invitations', scope.actorId],
      });
      client.removeQueries({
        predicate: (query) =>
          query.queryKey[0] === 'global-command-launcher' &&
          query.queryKey.includes(scope.actorId),
      });
      client.removeQueries({
        queryKey: ['workspace-select-current-workspace', scope.actorId],
      });
      client.removeQueries({
        queryKey: ['account-assurance-refresh', scope.actorId],
      });
      client.removeQueries({
        queryKey: ['connected-onboarding', scope.actorId],
      });
      clearOnboardingActorUncertain(
        client,
        connectedOnboardingProgressQueryKey(scope.actorId)
      );
      client.removeQueries({ queryKey: ['user-config'] });
    };
  }, [scope, parent, client]);
  return createElement(
    ActorContext.Provider,
    {
      key: actorId,
      value: parent && parent.actorId !== actorId ? null : scope,
    },
    children
  );
}

export function useWorkspaceActor() {
  return useContext(ActorContext);
}

export function useWorkspaceVisibility(enabled = true) {
  const scope = useWorkspaceActor();
  const actorId = scope?.actorId;
  const client = useQueryClient();
  const key = ['workspace-hidden', actorId] as const;
  const control = ownerControl(client, actorId ?? 'signed-out');
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [updateError, setUpdateError] = useState<Error | null>(null);
  const query = useQuery({
    queryKey: key,
    enabled: enabled && Boolean(scope),
    queryFn: async () => {
      scope!.assertActive();
      if (control.pending.size > 0) {
        const optimistic = client.getQueryData<string[]>(key);
        if (optimistic) return optimistic;
      }
      const requestRevision = control.revision;
      const response = await getCurrentUserHiddenWorkspaces(actorId!);
      scope!.assertActive();
      // A refresh started before a mutation cannot overwrite its optimistic state.
      if (requestRevision !== control.revision) {
        return (
          client.getQueryData<string[]>(key) ?? response.hiddenWorkspaceIds
        );
      }
      return response.hiddenWorkspaceIds;
    },
    // Changes arrive through setHidden, which invalidates this key; many shell
    // surfaces remount observers, so a short stale window only re-reads users/me.
    staleTime: 5 * 60_000,
    retry: (failureCount, error) =>
      failureCount < 1 &&
      !(
        error instanceof InternalApiError &&
        NON_RETRYABLE_STATUSES.has(error.status)
      ),
  });
  const accountDenied =
    query.error instanceof InternalApiError &&
    [401, 403, 409].includes(query.error.status);
  const ids = accountDenied ? undefined : query.data;
  async function setHidden(workspaceId: string, hidden: boolean) {
    if (!scope || !ids || control.pending.has(workspaceId)) return;
    scope.assertActive();
    const ownerKey = ['workspace-hidden', scope.actorId] as const;
    const wasHidden = ids.includes(workspaceId);
    control.pending.add(workspaceId);
    setPending(new Set(control.pending));
    setUpdateError(null);
    control.revision++;
    await client.cancelQueries({ queryKey: ownerKey });
    scope.assertActive();
    client.setQueryData<string[]>(ownerKey, (current = []) =>
      hidden
        ? [...new Set([...current, workspaceId])]
        : current.filter((id) => id !== workspaceId)
    );
    try {
      await updateCurrentUserHiddenWorkspace(
        workspaceId,
        hidden,
        scope.actorId
      );
      scope.assertActive();
    } catch (error) {
      try {
        scope.assertActive();
      } catch {
        return;
      }
      client.setQueryData<string[]>(ownerKey, (current = []) =>
        wasHidden
          ? [...new Set([...current, workspaceId])]
          : current.filter((id) => id !== workspaceId)
      );
      setUpdateError(
        error instanceof Error
          ? error
          : new Error('Unable to update Hidden workspaces')
      );
      throw error;
    } finally {
      control.pending.delete(workspaceId);
      try {
        scope.assertActive();
        setPending(new Set(control.pending));
        if (control.pending.size === 0) {
          void client.invalidateQueries({ queryKey: ownerKey });
        }
      } catch {
        /* An old account cannot publish into the next account. */
      }
    }
  }
  return {
    ...query,
    refetch: async () => {
      if (!scope) return null;
      try {
        scope.assertActive();
      } catch {
        return null;
      }
      const result = await query.refetch();
      try {
        scope.assertActive();
      } catch {
        return null;
      }
      if (!result.error) setUpdateError(null);
      return result;
    },
    accountDenied,
    actorId,
    hiddenIds: ids ?? [],
    known: ids !== undefined,
    pending,
    updateError,
    setHidden,
  };
}

export function watchOnboardingPatchInterference(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
) {
  const targetHash = hashKey(queryKey);
  const existing = queryClient.getQueryCache().find({ queryKey, exact: true });
  const clearedPreExisting = Boolean(existing?.state.isInvalidated);
  if (clearedPreExisting && existing) {
    existing.setState({ isInvalidated: false });
  }
  let invalidatedOrErrored = false;
  let externalWrite = false;
  let ignoringColdRevert = false;
  let ownedWriteCount: number | null = null;
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== targetHash) return;
    if (event.type === 'removed') {
      externalWrite = true;
      invalidatedOrErrored = true;
      return;
    }
    if (event.type !== 'updated') return;
    if (event.action.type === 'success') {
      if (
        ownedWriteCount !== null &&
        event.action.manual &&
        event.query.state.dataUpdateCount === ownedWriteCount
      ) {
        ownedWriteCount = null;
        return;
      }
      externalWrite = true;
      return;
    }
    if (event.action.type === 'setState') {
      const isColdRevert =
        ignoringColdRevert &&
        event.query.state.data === undefined &&
        event.query.state.fetchStatus === 'idle' &&
        !event.query.state.isInvalidated;
      if (isColdRevert) {
        ignoringColdRevert = false;
        return;
      }
      externalWrite = true;
      invalidatedOrErrored = true;
      return;
    }
    if (event.action.type === 'invalidate') {
      invalidatedOrErrored = true;
      return;
    }
    if (event.action.type === 'error') {
      invalidatedOrErrored = true;
    }
  });
  return {
    clearedPreExisting,
    clearOwnedWrite: () => {
      ownedWriteCount = null;
    },
    didExternalWrite: () => externalWrite,
    didInvalidateOrError: () => invalidatedOrErrored,
    setIgnoringColdRevert: (ignoring: boolean) => {
      ignoringColdRevert = ignoring;
    },
    setOwnedWrite: (expectedCount: number) => {
      ownedWriteCount = expectedCount;
    },
    unsubscribe,
  };
}
