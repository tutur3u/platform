'use client';
import type {
  MeetNavigationPlacement,
  MeetRoomView,
  MeetStageLayoutSnapshot,
} from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CallSurfaceState,
  canOpenRoomView,
  currentRoomView,
  type NavigationTargets,
  type RoomViewAccess,
  sameRoomView,
  surfaceFromView,
  targetCount,
} from '../components/room-navigation-policy';
import type { MeetRoomController } from '../lib/room-controller';
import {
  canRunLiveEntry,
  liveActivitiesEnabled,
  selectLiveActivities,
} from '../lib/live-activities-state';
import { activityOfView } from '../stage-layout/activity-ids';
import { runsRoomActivities } from '../tools/live-activities/activity-manager';
import { findMeetTool } from '../tools/registry';
import { useAutoFollow } from './use-auto-follow';
import { useFollowBroadcast } from './use-follow-broadcast';
import {
  type ApplyOptions,
  followToast,
  type PresenterView,
  useNavigationInbox,
} from './use-navigation-inbox';

export type { ApplyOptions, NavigationTargets };

export interface ApplyResult {
  reached?: MeetRoomView;
  back?: () => void;
}

export interface NavigationPerson {
  userId: string;
  displayName: string;
  avatarUrl?: string;
}

/** Someone leading the room, with the people following them right now. */
export interface FollowGroup {
  leader: NavigationPerson;
  followers: NavigationPerson[];
}

const viewKey = (view: MeetRoomView) =>
  view.surface === 'tool' ? `tool:${view.toolId}` : view.surface;

/** Display names for room surfaces, shared by the menus, banner and toasts. */
export function useSurfaceLabel() {
  const t = useTranslations('meet.call.surfaces');
  const all = useTranslations();
  return useCallback(
    (view: MeetRoomView) => {
      if (view.surface !== 'tool') return t(view.surface);
      const label = findMeetTool(view.toolId)?.label ?? view.toolId;
      return all.has(label) ? all(label) : label;
    },
    [t, all]
  );
}

/**
 * Follow & Summon for one person in the call. Hosts and co-hosts lead the
 * room (people follow their view) or summon people once; the room refuses
 * either from anyone else. Everyone sees who follows whom, may follow a
 * presenter again after declining or breaking away, and may always return
 * to their own view.
 */
export function useRoomNavigation({
  room,
  surface,
  layout,
  apply,
  onCloseActivity,
  onFollowStart,
  onReturn,
  access,
  ready,
  isOpen,
}: {
  room: MeetRoomController;
  surface: CallSurfaceState;
  /** The stage arrangement mirrored by this person's followers. */
  layout?: MeetStageLayoutSnapshot;
  /**
   * `forced` marks a move a host or co-host made, which opens the surface.
   * It may report the view the person is on afterwards when that is not
   * `next` (a view that opens nothing leaves them where they are), and a
   * `back` that undoes the move. `layout` is the leader's arrangement when
   * the move comes from someone this person follows.
   */
  apply: (next: CallSurfaceState, options: ApplyOptions) => ApplyResult | void;
  /**
   * Called when a host closes a specific activity for everyone in the room.
   * Return `false` if the activity was not open locally, to suppress the toast.
   */
  onCloseActivity?: (view: MeetRoomView) => boolean | void;
  /** Following starts from this person's own view: keep it to return to. */
  onFollowStart?: () => void;
  /** The person chose to return to their own view. */
  onReturn?: () => void;
  access: RoomViewAccess;
  /** False until the person is in the call; requests wait until then. */
  ready?: boolean;
  /** Whether this person already has a view open. */
  isOpen?: (view: MeetRoomView) => boolean;
}) {
  const t = useTranslations('meet.call');
  const label = useSurfaceLabel();
  const { state } = room;
  const view = currentRoomView(surface);
  const key = viewKey(view);
  const people = useMemo(
    () =>
      Object.values(state.participants).map((person) => ({
        userId: person.userId,
        displayName: person.displayName,
        avatarUrl: person.avatarUrl ?? undefined,
        followingUserId: person.followingUserId ?? null,
      })),
    [state.participants]
  );
  const others = useMemo<NavigationPerson[]>(
    () =>
      people
        .filter((person) => person.userId !== state.selfUserId)
        .map(({ followingUserId: _, ...person }) => person),
    [people, state.selfUserId]
  );
  const otherIds = useMemo(() => others.map((p) => p.userId), [others]);
  const nameOf = useCallback(
    (userId: string) =>
      state.participants[userId]?.displayName ?? t('navigation.someone'),
    [state.participants, t]
  );

  // The room's activity lead: the host or a co-host.
  const canManage = runsRoomActivities(state);
  const { autoFollow, setAutoFollow } = useAutoFollow();
  const [leading, setLeading] = useState<NavigationTargets | null>(null);
  // The room paces requests at 1 s; wait it out here.
  const [paused, setPaused] = useState(false);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  useEffect(() => () => clearTimeout(pauseTimer.current), []);
  const pace = () => {
    setPaused(true);
    clearTimeout(pauseTimer.current);
    pauseTimer.current = setTimeout(() => setPaused(false), 1000);
  };
  const [following, setFollowingState] = useState<string | null>(null);
  const followingRef = useRef(following);
  followingRef.current = following;
  const setFollowing = useCallback((next: string | null) => {
    followingRef.current = next;
    setFollowingState(next);
  }, []);
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const hooks = useRef({ onCloseActivity, onFollowStart, onReturn });
  hooks.current = { onCloseActivity, onFollowStart, onReturn };
  // Read through a ref so a request accepted later is checked against the
  // access the person has at that moment, not when the toast appeared.
  const accessRef = useRef(access);
  accessRef.current = access;
  const canOpen = useCallback(
    (next: MeetRoomView, forced: boolean) =>
      canOpenRoomView(next, accessRef.current, forced),
    []
  );
  // Presenters leading this person, with their latest surface.
  const presenters = useRef(new Map<string, PresenterView>()).current;
  const [presenterIds, setPresenterIds] = useState<readonly string[]>([]);
  const syncPresenters = useCallback(
    () => setPresenterIds([...presenters.keys()]),
    [presenters]
  );

  const go = useCallback((next: MeetRoomView, options: ApplyOptions) => {
    const previous = surfaceRef.current;
    const result = applyRef.current(
      surfaceFromView(next, previous.drawer),
      options
    );
    return (
      result?.back ?? (() => applyRef.current(previous, { forced: false }))
    );
  }, []);

  const startFollowing = useCallback(
    (
      leaderId: string,
      next: MeetRoomView | undefined,
      options: ApplyOptions
    ) => {
      if (followingRef.current !== leaderId) {
        if (!followingRef.current) hooks.current.onFollowStart?.();
        setFollowing(leaderId);
      }
      // An arrangement is mirrored even when its focused surface is one this
      // person may not open; the mirror leaves such activities out.
      if (next && (options.layout || canOpen(next, options.forced)))
        go(next, options);
    },
    [canOpen, go, setFollowing]
  );
  const endFollowing = useCallback(() => setFollowing(null), [setFollowing]);

  useNavigationInbox({
    events: state.navigation,
    selfUserId: state.selfUserId,
    followingRef,
    autoFollow,
    presenters,
    onPresenters: syncPresenters,
    canOpen,
    go,
    startFollowing,
    endFollowing,
    closeActivity: (closed) => hooks.current.onCloseActivity?.(closed),
    nameOf,
    label,
    liveActivities: {
      enabled: liveActivitiesEnabled(state),
      liveIds: selectLiveActivities(state).map((entry) => entry.id),
    },
    ready,
    isOpen,
  });

  // Give feedback when a targeted request is paced or has nobody to reach.
  const lastError = useRef<string | null>(null);
  useEffect(() => {
    const error = state.error;
    if (error === lastError.current) return;
    lastError.current = error;
    if (error === 'navigation_rate_limited')
      toast(t('navigation.rate_limited'));
    else if (error === 'navigation_no_targets')
      toast(t('navigation.no_targets'));
  }, [state.error, t]);

  // A presenter who left the call stops leading with them, and following
  // them ends. The stage is locked while following, so nothing else does.
  useEffect(() => {
    let changed = false;
    for (const leaderId of [...presenters.keys()])
      if (!state.participants[leaderId]) {
        presenters.delete(leaderId);
        toast.dismiss(followToast(leaderId));
        changed = true;
      }
    if (changed) syncPresenters();
    if (following && !state.participants[following]) setFollowing(null);
  }, [following, presenters, setFollowing, state.participants, syncPresenters]);

  // Losing host or co-host rights mid-session ends leading.
  useEffect(() => {
    if (!canManage) setLeading(null);
  }, [canManage]);

  const broadcast = useFollowBroadcast({
    request: room.requestNavigation,
    leading,
    otherIds,
    viewKey: key,
    view,
    layout,
  });

  // Who follows whom, from everyone's presence: the room shows it to all.
  const selfId = state.selfUserId;
  const groups = useMemo<FollowGroup[]>(() => {
    const byLeader = new Map<string, NavigationPerson[]>();
    for (const person of people) {
      const leaderId =
        person.userId === selfId ? following : person.followingUserId;
      if (!leaderId || !state.participants[leaderId]) continue;
      const { followingUserId: _, ...follower } = person;
      byLeader.set(leaderId, [...(byLeader.get(leaderId) ?? []), follower]);
    }
    return [...byLeader].map(([leaderId, followers]) => ({
      leader: {
        userId: leaderId,
        displayName: nameOf(leaderId),
        avatarUrl: state.participants[leaderId]?.avatarUrl ?? undefined,
      },
      followers,
    }));
  }, [people, selfId, following, state.participants, nameOf]);

  const reached = (targets: NavigationTargets) =>
    targetCount(targets, otherIds);
  const presenterId = presenterIds.at(-1) ?? null;
  return {
    selfUserId: selfId,
    view,
    surfaceName: label(view),
    onStage: view.surface === 'stage',
    others,
    canManage,
    /** Only hosts and co-hosts may lead or summon; the room enforces it. */
    allowed: canManage,
    paused,
    leading: leading ? { targets: leading, count: reached(leading) } : null,
    /** Who follows whom across the room, for everyone to see. */
    groups,
    /** People following this person right now. */
    followers:
      groups.find((group) => group.leader.userId === selfId)?.followers ?? [],
    startLeading: (targets: NavigationTargets) => {
      if (!canManage || !reached(targets) || paused) return;
      setLeading(targets);
      broadcast.start(targets);
      pace();
    },
    stopLeading: () => {
      if (leading)
        room.requestNavigation({ mode: 'follow.stop', targets: leading });
      setLeading(null);
    },
    summon: (
      targets: NavigationTargets,
      destination: MeetRoomView = view,
      placement?: MeetNavigationPlacement
    ) => {
      const count = reached(targets);
      if (!canManage || !count || paused) return;
      room.requestNavigation({
        mode: 'summon',
        targets,
        view: destination,
        ...(placement && destination.surface !== 'stage' ? { placement } : {}),
      });
      pace();
      toast.success(
        t(
          state.settings.navigationAutoAccept === false
            ? 'summon.sent'
            : 'summon.moved',
          { count }
        )
      );
    },
    closeForEveryone: async (destination: MeetRoomView): Promise<boolean> => {
      // A live activity closes through the room's list, which also returns
      // the people inside.
      const entry = selectLiveActivities(state).find(
        ({ id }) => id === activityOfView(destination)
      );
      if (entry && canRunLiveEntry(state, entry))
        return room.closeLiveActivity(entry.id).then(
          () => true,
          () => false
        );
      if (!canManage) return false;
      // Alone, there is nobody to tell, so the broadcast cooldown does not apply.
      if (!otherIds.length) return true;
      if (paused) return false;
      try {
        await room.closeActivityForEveryone(destination);
        pace();
        return true;
      } catch {
        return false;
      }
    },
    following: following
      ? { leaderId: following, name: nameOf(following) }
      : null,
    /** A presenter leading this person whom they are not following now. */
    presenter:
      presenterId && presenterId !== following
        ? { leaderId: presenterId, name: nameOf(presenterId) }
        : null,
    /** Follows the presenter again, where they are now. */
    follow: () => {
      const leaderId = presenterIds.at(-1);
      const latest = leaderId ? presenters.get(leaderId) : undefined;
      if (!leaderId || !latest) return;
      toast.dismiss(followToast(leaderId));
      startFollowing(leaderId, latest.view, {
        forced: latest.forced,
        layout: latest.layout,
      });
    },
    /** Leaves follow mode and returns to this person's own view. */
    stopFollowing: () => {
      if (!followingRef.current) return;
      setFollowing(null);
      hooks.current.onReturn?.();
      // Break away locally even if signaling is unavailable. The presence
      // publisher also sends the cleared follow state when signaling reopens.
      room.requestNavigation({ mode: 'follow.stop' });
    },
    autoFollow,
    setAutoFollow,
    /** Whether Follow & Summon ask people first (room policy). */
    autoAccept: state.settings.navigationAutoAccept !== false,
    setAutoAccept: canManage
      ? (navigationAutoAccept: boolean) =>
          room.updateSettings({ navigationAutoAccept })
      : undefined,
    sameView: (other: MeetRoomView) => sameRoomView(view, other),
  };
}

export type RoomNavigation = ReturnType<typeof useRoomNavigation>;
