'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listMeetActivityInstances,
  type MeetActivityInstance,
  type MeetActivityKind,
  updateMeetActivityInstances,
} from '@tuturuuu/internal-api/meet-call';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { useLiveActivities } from '../tools/live-activities/activities-store';
import {
  archivedDecks,
  deckReorderWrites,
  orderedDecks,
} from '../tools/live-activities/flashcards/deck-model';
import {
  applyLiveActivityInstanceToRoom,
  emptyLiveActivityMetadata,
  fitsActivityInstanceMetadata,
  instanceItemCount,
  isLiveActivityRoomReady,
  liveActivityContentKey,
  liveActivityItemCount,
  readLiveActivitySnapshotMetadata,
  restoresLiveActivityContent,
} from './activity-instance-live-bridge';

type InstanceList = Awaited<ReturnType<typeof listMeetActivityInstances>>;

/** The room has not confirmed its state, so nothing is saved or replaced. */
class RoomNotReadyError extends Error {
  constructor() {
    super('Live activity room not ready');
  }
}

/** The room's content is over the saved-instance size limit. */
class DeckTooLargeError extends Error {
  constructor() {
    super('Activity instance metadata too large');
  }
}

/** The room refused new content and the server could not switch back. */
class RollbackFailedError extends Error {
  constructor() {
    super('Activity instance rollback failed');
  }
}

type InstanceWrite = {
  id: string;
  title?: string;
  /** Settings merged into the stored metadata; null removes a key. */
  patch?: Record<string, unknown>;
};

/** Applies a metadata patch the way the server merges it. */
function patchMetadata(
  metadata: Record<string, unknown>,
  patch: Record<string, unknown>
) {
  const next: Record<string, unknown> = { ...metadata };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** Marks `instance` active in a cached list, adding it when it is new. */
export function withActiveInstance(
  list: InstanceList | undefined,
  instance: MeetActivityInstance
): InstanceList | undefined {
  if (!list) return list;
  const known = list.instances.some((item) => item.id === instance.id);
  const instances = (
    known ? list.instances : [instance, ...list.instances]
  ).map((item) =>
    item.id === instance.id
      ? { ...item, ...instance, isActive: true }
      : { ...item, isActive: false }
  );
  return { ...list, activeInstanceId: instance.id, instances };
}

const KNOWN_KINDS = new Set<MeetActivityKind>([
  'board',
  'programming',
  'document',
  'polls',
  'quiz',
  'live-qa',
  'live-flashcards',
  'live-game',
  'live-icebreaker',
  'live-assessment',
  'upskii',
  'pen-whiteboard',
  'timers',
  'whiteboard',
  'breakouts',
]);

/** Activities that render their own dedicated native switcher inside the panel. */
const NATIVE_SWITCHER_KINDS = new Set<MeetActivityKind>([
  'board',
  'programming',
]);

export function stageActivityToKind(
  activityId: string
): MeetActivityKind | null {
  const bare = activityId.startsWith('tool:')
    ? activityId.slice('tool:'.length)
    : activityId;
  return KNOWN_KINDS.has(bare as MeetActivityKind)
    ? (bare as MeetActivityKind)
    : null;
}

export function usesGenericInstanceSwitcher(activityId: string): boolean {
  const kind = stageActivityToKind(activityId);
  return !!kind && !NATIVE_SWITCHER_KINDS.has(kind);
}

/**
 * Manages persisted workspace + meeting-series instances for an activity:
 * auto-creates once, reuses across reopens and recurring sessions, and lets
 * managers switch to an existing instance or start a fresh one.
 */
export function useActivityInstance({
  meetingId,
  accountId,
  activityId,
  activityLabel,
  canManage,
  enabled,
}: {
  meetingId: string;
  accountId: string;
  activityId: string;
  activityLabel: string;
  canManage: boolean;
  enabled: boolean;
}) {
  const t = useTranslations('meet.call.activity_instances');
  const client = useQueryClient();
  const kind = stageActivityToKind(activityId);
  const activeEnabled = enabled && !!kind;
  const baseKey = ['meet-activity-instances', meetingId, accountId, kind];
  const scopeKey = `${meetingId}:${accountId}:${kind ?? ''}`;
  const ensuredScopeRef = useRef<string | null>(null);
  const hydratedIdRef = useRef<string | null>(null);
  // The room's content identity: when the host switches instances everyone
  // receives new content, so every reader refetches which instance is active
  // instead of keeping the name it cached before the switch.
  const room = useLiveActivities(meetingId);
  const contentKey = kind ? liveActivityContentKey(room, kind) : '';
  // A hydrate sent on load that the room has not echoed yet: an empty room
  // then means "not loaded", not "empty deck".
  const pendingHydrateRef = useRef<string | null>(null);
  if (contentKey !== '') pendingHydrateRef.current = null;

  const query = useQuery({
    queryKey: [...baseKey, contentKey],
    placeholderData: (previous) => previous,
    enabled: activeEnabled,
    queryFn: async () => {
      if (!kind) throw new Error('Unknown activity kind');
      const current = await listMeetActivityInstances(meetingId, kind);
      if (
        current.instances.length === 0 &&
        current.canManage &&
        canManage &&
        ensuredScopeRef.current !== scopeKey
      ) {
        ensuredScopeRef.current = scopeKey;
        try {
          const snapshot = readLiveActivitySnapshotMetadata(meetingId, kind);
          await updateMeetActivityInstances(meetingId, {
            action: 'ensure',
            activityKind: kind,
            title: activityLabel.trim().slice(0, 120) || kind,
            ...(snapshot ? { metadata: snapshot } : {}),
          });
          return await listMeetActivityInstances(meetingId, kind);
        } catch {
          return current;
        }
      }
      const active =
        current.instances.find((item) => item.isActive) ??
        current.instances[0] ??
        null;
      if (
        active &&
        current.canManage &&
        canManage &&
        hydratedIdRef.current !== active.id
      ) {
        hydratedIdRef.current = active.id;
        if (
          applyLiveActivityInstanceToRoom(meetingId, kind, active.metadata, {
            onlyIfEmpty: true,
            deck: active.id,
          })
        )
          pendingHydrateRef.current = active.id;
      }
      return current;
    },
    staleTime: 30_000,
    retry: false,
  });

  const listed = query.data?.instances ?? [];
  const instances = orderedDecks(listed);
  const active: MeetActivityInstance | null =
    listed.find((item) => item.isActive) ?? instances[0] ?? null;
  const restores = !!kind && restoresLiveActivityContent(kind);

  const markActive = (instance: MeetActivityInstance) =>
    client.setQueriesData<InstanceList>({ queryKey: baseKey }, (list) =>
      withActiveInstance(list, instance)
    );

  /** The room holds a confirmed view the save and restore can rely on. */
  const assertRoomReady = () => {
    if (!kind || !restores) return;
    if (
      !isLiveActivityRoomReady(meetingId) ||
      (pendingHydrateRef.current !== null && contentKey === '')
    )
      throw new RoomNotReadyError();
  };

  /**
   * Saves the room's content on the instance it belongs to before the room
   * shows another one. An empty room saves an empty instance. Only the
   * content and progress keys are sent, so the deck's own settings (position,
   * archive flag) are merged on the server, and progress the room no longer
   * holds is cleared. The server refuses the save when another manager
   * switched first, and when the room will be replaced any failed save, or
   * content over the size limit, stops the switch.
   */
  const persistCurrentSnapshot = async (from: MeetActivityInstance | null) => {
    if (!kind || !from || !canManage) return;
    const snapshot =
      readLiveActivitySnapshotMetadata(meetingId, kind) ??
      (restores ? emptyLiveActivityMetadata(kind) : null);
    if (!snapshot) return;
    const patch =
      kind === 'live-flashcards'
        ? { ...snapshot, progress: snapshot.progress ?? null }
        : snapshot;
    if (!fitsActivityInstanceMetadata(patchMetadata(from.metadata, patch))) {
      // Content the room replaces stops the action; other content is left
      // unsaved, and either way the host is told why.
      if (restores) throw new DeckTooLargeError();
      toast.error(t('too_large'));
      return;
    }
    try {
      await updateMeetActivityInstances(meetingId, {
        action: 'update',
        instanceId: from.id,
        activityKind: kind,
        metadataPatch: patch,
        expectedActiveInstanceId: from.id,
      });
    } catch (error) {
      if (restores) throw error;
    }
  };

  /**
   * The server already marked `instance` active; this shows it in the room,
   * then marks it active locally. When the room refuses the content, the
   * server is switched back to `from`; once that succeeds, a deck created for
   * this action is no longer active and is archived. A rollback that fails,
   * or one with no deck to return to, is reported instead of ignored.
   */
  const openInRoom = async (
    instance: MeetActivityInstance,
    from: MeetActivityInstance | null,
    options: { clear?: boolean; replace?: boolean; created?: boolean }
  ) => {
    if (
      kind &&
      restores &&
      !applyLiveActivityInstanceToRoom(
        meetingId,
        kind,
        options.clear ? undefined : instance.metadata,
        { clear: options.clear, replace: options.replace, deck: instance.id }
      )
    ) {
      const rolledBack = from
        ? await updateMeetActivityInstances(meetingId, {
            action: 'switch',
            instanceId: from.id,
          }).then(
            () => true,
            () => false
          )
        : false;
      if (rolledBack && options.created)
        await updateMeetActivityInstances(meetingId, {
          action: 'update',
          instanceId: instance.id,
          activityKind: kind,
          metadataPatch: { archived: true },
        }).catch(() => toast.error(t('action_failed')));
      throw rolledBack ? new RoomNotReadyError() : new RollbackFailedError();
    }
    hydratedIdRef.current = instance.id;
    markActive(instance);
    return instance;
  };

  const onActionError = (error: unknown) =>
    toast.error(
      t(
        error instanceof RoomNotReadyError
          ? 'room_not_ready'
          : error instanceof RollbackFailedError
            ? 'rollback_failed'
            : error instanceof DeckTooLargeError ||
                (error as { status?: number })?.status === 413
              ? 'too_large'
              : (error as { status?: number })?.status === 409
                ? 'instance_changed'
                : 'action_failed'
      )
    );

  const switchMutation = useMutation({
    mutationFn: async (instanceId: string) => {
      assertRoomReady();
      const from = active;
      await persistCurrentSnapshot(from);
      const result = await updateMeetActivityInstances(meetingId, {
        action: 'switch',
        instanceId,
      });
      return openInRoom(result.instance, from, { replace: true });
    },
    onError: onActionError,
    onSettled: () => client.invalidateQueries({ queryKey: baseKey }),
  });

  const freshMutation = useMutation({
    mutationFn: async (customTitle?: string) => {
      if (!kind) throw new Error('Unknown activity kind');
      assertRoomReady();
      const from = active;
      await persistCurrentSnapshot(from);
      const fallback = t('numbered_title', {
        title: activityLabel,
        index: instances.length + 1,
      });
      const title = (customTitle?.trim() || fallback).slice(0, 120);
      const result = await updateMeetActivityInstances(meetingId, {
        action: 'create',
        activityKind: kind,
        title,
        metadata: {},
      });
      return openInRoom(result.instance, from, { clear: true, created: true });
    },
    onError: onActionError,
    onSettled: () => client.invalidateQueries({ queryKey: baseKey }),
  });

  /** Copies a deck (the room's live cards for the active one) and opens it. */
  const duplicateMutation = useMutation({
    mutationFn: async (instanceId: string) => {
      if (!kind) throw new Error('Unknown activity kind');
      const source = listed.find((item) => item.id === instanceId);
      if (!source) throw new Error('Unknown activity instance');
      assertRoomReady();
      const from = active;
      await persistCurrentSnapshot(from);
      const live =
        source.id === from?.id
          ? readLiveActivitySnapshotMetadata(meetingId, kind)
          : null;
      // The copy starts with the cards only: no position, archive flag or
      // progress from the source deck.
      const cards = (live ?? source.metadata).cards;
      const content = Array.isArray(cards) ? { cards } : {};
      const result = await updateMeetActivityInstances(meetingId, {
        action: 'create',
        activityKind: kind,
        title: t('copy_title', { title: source.title }).slice(0, 120),
        metadata: content,
      });
      return openInRoom(result.instance, from, {
        replace: true,
        created: true,
      });
    },
    onError: onActionError,
    onSettled: () => client.invalidateQueries({ queryKey: baseKey }),
  });

  /**
   * Renames, reorders, archives or restores decks. Each write sends only the
   * title or the changed settings, never cards from the cached list, so a
   * deck saved since the list loaded keeps its cards.
   */
  const editMutation = useMutation({
    mutationFn: async (writes: InstanceWrite[]) => {
      for (const write of writes)
        await updateMeetActivityInstances(meetingId, {
          action: 'update',
          instanceId: write.id,
          ...(kind ? { activityKind: kind } : {}),
          ...(write.title ? { title: write.title } : {}),
          ...(write.patch ? { metadataPatch: write.patch } : {}),
        });
    },
    onMutate: (writes) =>
      client.setQueriesData<InstanceList>({ queryKey: baseKey }, (list) =>
        list
          ? {
              ...list,
              instances: list.instances.map((item) => {
                const write = writes.find(({ id }) => id === item.id);
                return write
                  ? {
                      ...item,
                      title: write.title ?? item.title,
                      metadata: write.patch
                        ? patchMetadata(item.metadata, write.patch)
                        : item.metadata,
                    }
                  : item;
              }),
            }
          : list
      ),
    onError: onActionError,
    onSettled: () => client.invalidateQueries({ queryKey: baseKey }),
  });

  const rename = (instanceId: string, title: string) => {
    const clean = title.trim().slice(0, 120);
    if (clean) editMutation.mutate([{ id: instanceId, title: clean }]);
  };
  const move = (instanceId: string, offset: number) => {
    const writes = deckReorderWrites(listed, instanceId, offset);
    if (writes.length > 0)
      editMutation.mutate(
        writes.map(({ id, position }) => ({ id, patch: { position } }))
      );
  };
  /**
   * Archives a deck the room is not on. The server also refuses to archive
   * the active deck, so another host's switch cannot be archived from a
   * stale picker.
   */
  const archive = (instanceId: string) => {
    if (instanceId === active?.id) return;
    editMutation.mutate([{ id: instanceId, patch: { archived: true } }]);
  };
  /** Returns an archived deck to the list with its cards and settings. */
  const restore = (instanceId: string) =>
    editMutation.mutate([{ id: instanceId, patch: { archived: null } }]);

  const liveCount = kind ? liveActivityItemCount(room, kind) : null;
  /** Items in `item`: the room's live count for the instance it shows. */
  const itemCount = (item: MeetActivityInstance) =>
    !kind
      ? null
      : item.id === active?.id && restores && liveCount !== null
        ? liveCount
        : instanceItemCount(kind, item.metadata);

  return {
    kind,
    instances,
    active,
    itemCount,
    canManage: (query.data?.canManage ?? false) && canManage,
    loading: query.isPending,
    /** Archived instances, for an archive view to list. */
    archived: archivedDecks(listed),
    room,
    pending:
      switchMutation.isPending ||
      freshMutation.isPending ||
      duplicateMutation.isPending ||
      editMutation.isPending,
    switchTo: (instanceId: string) => switchMutation.mutate(instanceId),
    startFresh: (title?: string) => freshMutation.mutate(title),
    duplicate: (instanceId: string) => duplicateMutation.mutate(instanceId),
    rename,
    move,
    archive,
    restore,
  };
}
