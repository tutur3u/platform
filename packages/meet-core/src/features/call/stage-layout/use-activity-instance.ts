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
import {
  applyLiveActivityInstanceToRoom,
  readLiveActivitySnapshotMetadata,
} from './activity-instance-live-bridge';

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
  const key = ['meet-activity-instances', meetingId, accountId, kind];
  const scopeKey = `${meetingId}:${accountId}:${kind ?? ''}`;
  const ensuredScopeRef = useRef<string | null>(null);
  const hydratedIdRef = useRef<string | null>(null);

  const query = useQuery({
    queryKey: key,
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

  const persistCurrentSnapshot = async () => {
    if (!kind || !active || !canManage) return;
    const snapshot = readLiveActivitySnapshotMetadata(meetingId, kind);
    if (!snapshot) return;
    try {
      await updateMeetActivityInstances(meetingId, {
        action: 'update',
        instanceId: active.id,
        metadata: snapshot,
      });
    } catch {
      // Best-effort snapshot capture before switching or starting fresh.
    }
  };

  const switchMutation = useMutation({
    mutationFn: async (instanceId: string) => {
      await persistCurrentSnapshot();
      const result = await updateMeetActivityInstances(meetingId, {
        action: 'switch',
        instanceId,
      });
      if (kind) {
        hydratedIdRef.current = result.instance.id;
        applyLiveActivityInstanceToRoom(
          meetingId,
          kind,
          result.instance.metadata
        );
      }
      return result.instance;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
    onError: () => toast.error(t('action_failed')),
  });

  const freshMutation = useMutation({
    mutationFn: async (customTitle?: string) => {
      if (!kind) throw new Error('Unknown activity kind');
      await persistCurrentSnapshot();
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
      applyLiveActivityInstanceToRoom(meetingId, kind, undefined, {
        clear: true,
      });
      return result.instance;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
    onError: () => toast.error(t('action_failed')),
  });

  return {
    kind,
    instances,
    active,
    canManage: (query.data?.canManage ?? false) && canManage,
    loading: query.isPending,
    pending: switchMutation.isPending || freshMutation.isPending,
    switchTo: (instanceId: string) => switchMutation.mutate(instanceId),
    startFresh: (title?: string) => freshMutation.mutate(title),
  };
}
