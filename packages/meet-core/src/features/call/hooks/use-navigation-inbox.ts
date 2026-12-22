'use client';
import type {
  MeetNavigationPlacement,
  MeetRoomView,
  MeetStageLayoutSnapshot,
} from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type RefObject, useEffect, useRef } from 'react';
import {
  decideNavigation,
  type NavigationEvent,
  settleHeldNavigation,
  unseenNavigation,
} from '../components/room-navigation-policy';
import { activityOfView } from '../stage-layout/activity-ids';
import {
  isLiveView,
  type LiveInboxState,
  useLiveCloseCountdown,
} from './live-activity-inbox';

export interface NavigationSource {
  id: string;
  leader: string;
  kind: 'summon' | 'follow';
}

export interface ApplyOptions {
  forced: boolean;
  layout?: MeetStageLayoutSnapshot;
  /** Summon only: show the activity alone or alongside what is open. */
  placement?: MeetNavigationPlacement;
  /** Absent when restoring a surface through Go back or Follow again. */
  source?: NavigationSource;
}

/** The latest surface of a presenter who is leading this person. */
export interface PresenterView {
  view?: MeetRoomView;
  layout?: MeetStageLayoutSnapshot;
  forced: boolean;
}

// One toast per sender: a repeated request replaces the earlier one.
const summonToast = (userId: string) => `meet-summon:${userId}`;
export const followToast = (userId: string) => `meet-follow:${userId}`;
const blockedToast = (userId: string) => `meet-navigation-blocked:${userId}`;

/**
 * Handles each incoming Follow & Summon event once, by id. It also keeps the
 * latest surface of every presenter leading this person, followed or not, so
 * someone who declined or broke away can follow again without a new request.
 *
 * The room admits people while they are still on the device preview, where
 * nothing may open yet. Requests wait there until `ready`, rather than being
 * answered once as unavailable and lost.
 */
export function useNavigationInbox({
  events,
  selfUserId,
  followingRef,
  autoFollow,
  presenters,
  onPresenters,
  canOpen,
  go,
  startFollowing,
  endFollowing,
  closeActivity,
  nameOf,
  label,
  liveActivities = { enabled: false, liveIds: [] },
  ready = true,
  isOpen = () => false,
}: {
  events: readonly (NavigationEvent & { id: string })[] | undefined;
  selfUserId: string | null;
  followingRef: RefObject<string | null>;
  autoFollow: boolean;
  presenters: Map<string, PresenterView>;
  /** The presenters map changed: someone started or stopped leading. */
  onPresenters: () => void;
  canOpen: (view: MeetRoomView, forced: boolean) => boolean;
  go: (view: MeetRoomView, options: ApplyOptions) => (() => void) | undefined;
  startFollowing: (
    leaderId: string,
    view: MeetRoomView | undefined,
    options: ApplyOptions
  ) => void;
  endFollowing: () => void;
  closeActivity: (view: MeetRoomView) => boolean | void;
  nameOf: (userId: string) => string;
  label: (view: MeetRoomView) => string;
  /** The room's live activities: their Summons invite and their close waits. */
  liveActivities?: LiveInboxState;
  /** The person is in the call, and what joining opens has opened. */
  ready?: boolean;
  /** Whether this person already has the view open. */
  isOpen?: (view: MeetRoomView) => boolean;
}) {
  const t = useTranslations('meet.call');
  const seen = useRef(new Set<string>());
  const live = useRef({ go, startFollowing, endFollowing, closeActivity });
  live.current = { go, startFollowing, endFollowing, closeActivity };
  const autoFollowRef = useRef(autoFollow);
  autoFollowRef.current = autoFollow;
  const liveRef = useRef(liveActivities);
  liveRef.current = liveActivities;
  const closeCountdown = useLiveCloseCountdown();
  const countdown = useRef(closeCountdown);
  countdown.current = closeCountdown;
  // An activity that goes live again keeps this person in it.
  const liveKey = liveActivities?.liveIds.join('|') ?? '';
  const listed = useRef(new Set<string>());
  // Everything listed so far, to tell an activity that ended from one that
  // was never live.
  const everListed = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(liveKey ? liveKey.split('|') : []);
    for (const id of now) everListed.current.add(id);
    countdown.current.cancel([...now].filter((id) => !listed.current.has(id)));
    listed.current = now;
  }, [liveKey]);

  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const holding = useRef(false);

  useEffect(() => {
    if (!ready) {
      holding.current = true;
      return;
    }
    const held = holding.current;
    holding.current = false;
    const ended = (event: NavigationEvent) =>
      !!event.ask &&
      !!event.view &&
      everListed.current.has(activityOfView(event.view) ?? '') &&
      !isLiveView(liveRef.current, event.view);
    const fresh = unseenNavigation(events, seen.current);
    let changed = false;
    for (const event of held ? settleHeldNavigation(fresh, ended) : fresh) {
      const handlers = live.current;
      if (event.from !== selfUserId) {
        if (event.mode === 'follow' || event.mode === 'follow.update') {
          changed ||= !presenters.has(event.from);
          presenters.set(event.from, {
            view: event.view,
            layout: event.layout,
            forced: event.forced,
          });
        } else if (event.mode === 'follow.stop') {
          changed ||= presenters.delete(event.from);
        }
      }
      const decision = decideNavigation(event, {
        selfUserId,
        following: followingRef.current,
        canOpen,
        autoFollow: autoFollowRef.current,
      });
      const name = nameOf(event.from);
      const source: NavigationSource = {
        id: event.id,
        leader: name,
        kind: event.mode === 'summon' ? 'summon' : 'follow',
      };
      switch (decision.kind) {
        case 'navigate': {
          const placement = decision.placement;
          handlers.endFollowing();
          const back = handlers.go(decision.view, {
            forced: event.forced,
            placement,
            source,
          });
          toast(t('summon.brought', { name, surface: label(decision.view) }), {
            id: summonToast(event.from),
            action: back
              ? { label: t('summon.go_back'), onClick: back }
              : undefined,
          });
          break;
        }
        case 'invite': {
          const { view, placement } = decision;
          // Joining already opened it, as the room's default.
          if (held && isOpenRef.current(view)) break;
          const invite = isLiveView(liveRef.current, view)
            ? t('activities.invite_title', { name, activity: label(view) })
            : t('summon.invite', { name, surface: label(view) });
          toast(invite, {
            id: summonToast(event.from),
            duration: 15_000,
            action: {
              label: t('summon.join'),
              onClick: () => {
                if (!canOpen(view, event.forced))
                  return void toast(
                    t('summon.blocked', { name, surface: label(view) }),
                    { id: blockedToast(event.from) }
                  );
                // Joining a summon leaves follow mode.
                live.current.endFollowing();
                live.current.go(view, {
                  forced: event.forced,
                  placement,
                  source,
                });
              },
            },
            cancel: { label: t('navigation.not_now'), onClick: () => {} },
          });
          break;
        }
        case 'blocked':
          toast(t('summon.blocked', { name, surface: label(decision.view) }), {
            id: blockedToast(event.from),
          });
          break;
        case 'follow-start':
          handlers.startFollowing(decision.leaderId, decision.view, {
            forced: event.forced,
            layout: decision.layout,
            source,
          });
          toast(t('follow.started', { name }), {
            id: followToast(decision.leaderId),
          });
          break;
        case 'follow-invite': {
          const leaderId = decision.leaderId;
          toast(t('follow.ask', { name }), {
            id: followToast(leaderId),
            duration: 15_000,
            action: {
              label: t('follow.accept'),
              onClick: () => {
                // The presenter may have moved since asking; follow them there.
                const latest = presenters.get(leaderId);
                if (!latest) return;
                live.current.startFollowing(leaderId, latest.view, {
                  forced: latest.forced,
                  layout: latest.layout,
                  source,
                });
              },
            },
            cancel: { label: t('navigation.not_now'), onClick: () => {} },
          });
          break;
        }
        case 'follow-apply':
          handlers.go(decision.view, {
            forced: event.forced,
            layout: decision.layout,
            source,
          });
          break;
        case 'follow-end':
          handlers.endFollowing();
          toast(t('follow.ended_by_leader', { name }), {
            id: followToast(decision.leaderId),
          });
          break;
        case 'follow-withdrawn':
          toast.dismiss(followToast(decision.leaderId));
          break;
        case 'activity-close':
          if (liveRef.current.enabled) {
            const closed = decision.view;
            countdown.current.start(
              closed,
              t('activities.closed_toast', { name, activity: label(closed) }),
              t('activities.return_now'),
              () => live.current.closeActivity(closed),
              () => isLiveView(liveRef.current, closed)
            );
          } else if (handlers.closeActivity(decision.view) !== false)
            toast(
              t('stage_layout.closed_for_everyone_notice', {
                name,
                surface: label(decision.view),
              })
            );
          break;
      }
    }
    if (changed) onPresenters();
  }, [
    ready,
    events,
    selfUserId,
    followingRef,
    presenters,
    onPresenters,
    canOpen,
    nameOf,
    label,
    t,
  ]);
}
