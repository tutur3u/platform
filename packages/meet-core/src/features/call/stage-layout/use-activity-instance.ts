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
  applyLiveActivityInstanceToRoom,
  instanceItemCount,
  liveActivityContentKey,
  liveActivityItemCount,
  readLiveActivitySnapshotMetadata,
  restoresLiveActivityContent,
} from './activity-instance-live-bridge';

type InstanceList = Awaited<ReturnType<typeof listMeetActivityInstances>>;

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
        applyLiveActivityInstanceToRoom(meetingId, kind, active.metadata, {
          onlyIfEmpty: true,
        });
      }
      return current;
    },
    staleTime: 30_000,
    retry: false,
  });

  const instances = query.data?.instances ?? [];
  const active: MeetActivityInstance | null =
    instances.find((item) => item.isActive) ?? instances[0] ?? null;
  const restores = !!kind && restoresLiveActivityContent(kind);

  const markActive = (instance: MeetActivityInstance) =>
    client.setQueriesData<InstanceList>({ queryKey: baseKey }, (list) =>
      withActiveInstance(list, instance)
    );

  /**
   * Saves the room's content on the instance it belongs to before the room
   * shows another one. When the room will be replaced, a failed save stops the
   * switch so the current content is never lost.
   */
  const persistCurrentSnapshot = async (from: MeetActivityInstance | null) => {
    if (!kind || !from || !canManage) return;
    const snapshot = readLiveActivitySnapshotMetadata(meetingId, kind);
    if (!snapshot) return;
    try {
      await updateMeetActivityInstances(meetingId, {
        action: 'update',
        instanceId: from.id,
        metadata: snapshot,
      });
    } catch (error) {
      if (restores) throw error;
    }
  };

  const applyToRoom = (
    metadata: Record<string, unknown> | undefined,
    options: { clear?: boolean; replace?: boolean }
  ) => {
    if (!kind || !restores) return;
    if (!applyLiveActivityInstanceToRoom(meetingId, kind, metadata, options))
      throw new Error('Live activity room unavailable');
  };

  const switchMutation = useMutation({
    mutationFn: async (instanceId: string) => {
      await persistCurrentSnapshot(active);
      const result = await updateMeetActivityInstances(meetingId, {
        action: 'switch',
        instanceId,
      });
      hydratedIdRef.current = result.instance.id;
      markActive(result.instance);
      applyToRoom(result.instance.metadata, { replace: true });
      return result.instance;
    },
    onError: () => toast.error(t('action_failed')),
    onSettled: () => client.invalidateQueries({ queryKey: baseKey }),
  });

  const freshMutation = useMutation({
    mutationFn: async (customTitle?: string) => {
      if (!kind) throw new Error('Unknown activity kind');
      await persistCurrentSnapshot(active);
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
      hydratedIdRef.current = result.instance.id;
      markActive(result.instance);
      applyToRoom(undefined, { clear: true });
      return result.instance;
    },
    onError: () => toast.error(t('action_failed')),
    onSettled: () => client.invalidateQueries({ queryKey: baseKey }),
  });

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
    pending: switchMutation.isPending || freshMutation.isPending,
    switchTo: (instanceId: string) => switchMutation.mutate(instanceId),
    startFresh: (title?: string) => freshMutation.mutate(title),
  };
}
