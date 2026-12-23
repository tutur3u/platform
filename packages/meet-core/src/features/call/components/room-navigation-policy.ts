import type {
  MeetNavigationMode,
  MeetNavigationPlacement,
  MeetRoomView,
  MeetStageLayoutSnapshot,
} from '@tuturuuu/realtime/meet';
import { BOARD_ACTIVITY } from '../stage-layout/activity-ids';

/** What the call shows this person right now, as call-shell tracks it. */
export interface CallSurfaceState {
  programming: boolean;
  document: boolean;
  /** A side drawer such as chat or people; it is not a surface. */
  drawer: string | null;
  /** The activity to open or focus: a tool as `tool:<id>`, or the board. */
  tool?: string | null;
}

export interface NavigationEvent {
  id: string;
  mode: MeetNavigationMode;
  from: string;
  view?: MeetRoomView;
  /** The leader's stage arrangement, which Follow mirrors. */
  layout?: MeetStageLayoutSnapshot;
  /** A host or co-host sent it, so it may open what they bring people to. */
  forced: boolean;
  /** The room asks people to accept before moving (`navigationAutoAccept` off). */
  ask?: boolean;
  /** Summon only: show the activity alone or alongside what is open. */
  placement?: MeetNavigationPlacement;
}

export type NavigationTargets = 'everyone' | string[];

/** The surface a leader would bring people to: collaboration, the board, then a tool panel. */
export function currentRoomView(surface: CallSurfaceState): MeetRoomView {
  if (surface.programming) return { surface: 'programming' };
  if (surface.document) return { surface: 'document' };
  if (surface.tool === BOARD_ACTIVITY) return { surface: 'board' };
  const focusedTool = surface.tool ?? surface.drawer;
  const toolId = focusedTool?.startsWith('tool:')
    ? focusedTool.slice('tool:'.length)
    : null;
  return toolId ? { surface: 'tool', toolId } : { surface: 'stage' };
}

export function sameRoomView(a: MeetRoomView, b: MeetRoomView) {
  if (a.surface !== b.surface) return false;
  return (
    a.surface !== 'tool' || (b.surface === 'tool' && a.toolId === b.toolId)
  );
}

/**
 * Drawers that are not surfaces (chat, people, notes) survive navigation. A
 * tool view carries its stage id in `tool` for the call to open or focus.
 */
export function surfaceFromView(
  view: MeetRoomView,
  drawer: string | null
): CallSurfaceState {
  const keepDrawer = drawer?.startsWith('tool:') ? null : drawer;
  switch (view.surface) {
    case 'programming':
      return { programming: true, document: false, drawer: keepDrawer };
    case 'document':
      return { programming: false, document: true, drawer: keepDrawer };
    case 'tool':
      return {
        programming: false,
        document: false,
        drawer: keepDrawer,
        tool: `tool:${view.toolId}`,
      };
    case 'board':
      return {
        programming: false,
        document: false,
        drawer: keepDrawer,
        tool: BOARD_ACTIVITY,
      };
    default:
      return { programming: false, document: false, drawer: keepDrawer };
  }
}

/** What this person may open, as the call already decides it elsewhere. */
export interface RoomViewAccess {
  /** May browse Co-Programming, the live document and the tools themselves. */
  browse: boolean;
  /** Signed in: Co-Programming and the live document need an account. */
  account: boolean;
  /** May open the Tuturuuu Whiteboard; follows `account` when unset. */
  board?: boolean;
  /** Tool panels exist for this call right now. */
  tools: boolean;
  /** Tool ids the registry knows; an unknown id opens nothing. */
  toolIds: readonly string[];
}

/**
 * A host or co-host who brings someone along (`forced`) also opens the surface
 * for them, which is how "hosts only" rooms share an activity. An invitation
 * from anyone else opens only what the recipient could already browse.
 */
export function canOpenRoomView(
  view: MeetRoomView,
  access: RoomViewAccess,
  forced: boolean
) {
  if (view.surface === 'stage') return true;
  if (!forced && !access.browse) return false;
  if (view.surface === 'tool')
    return access.tools && access.toolIds.includes(view.toolId);
  if (view.surface === 'board') return access.board ?? access.account;
  return access.account;
}

export type NavigationDecision =
  | { kind: 'ignore' }
  | {
      kind: 'navigate';
      view: MeetRoomView;
      placement?: MeetNavigationPlacement;
    }
  | { kind: 'invite'; view: MeetRoomView; placement?: MeetNavigationPlacement }
  | { kind: 'blocked'; view: MeetRoomView }
  | {
      kind: 'follow-start';
      leaderId: string;
      view?: MeetRoomView;
      layout?: MeetStageLayoutSnapshot;
    }
  | {
      kind: 'follow-invite';
      leaderId: string;
      view?: MeetRoomView;
      layout?: MeetStageLayoutSnapshot;
    }
  | {
      kind: 'follow-apply';
      view: MeetRoomView;
      layout?: MeetStageLayoutSnapshot;
    }
  | { kind: 'follow-end'; leaderId: string }
  | { kind: 'follow-withdrawn'; leaderId: string }
  | { kind: 'activity-close'; view: MeetRoomView };

/** Gap between a leader's follow updates; just above the room's own pacing. */
export const FOLLOW_UPDATE_GAP_MS = 1100;

/**
 * When the next follow update may go out. A leader who switches twice in a row
 * still ends with followers on the last surface: the second switch waits for
 * the gap instead of being dropped by the room.
 */
export function followUpdateDelay(lastSentAt: number, now: number) {
  return Math.max(0, lastSentAt + FOLLOW_UPDATE_GAP_MS - now);
}

/**
 * One incoming navigation event, decided against what this person is doing.
 * Only hosts and co-hosts reach anyone (`forced`). A Summon moves people at
 * once unless the room asks first; a Follow start also asks when this person
 * turned auto-follow off. Anything not forced, as from an older client, asks.
 */
export function decideNavigation(
  event: NavigationEvent,
  context: {
    selfUserId: string | null;
    following: string | null;
    canOpen: (view: MeetRoomView, forced: boolean) => boolean;
    /** This person's own choice; unset means follow presenters at once. */
    autoFollow?: boolean;
  }
): NavigationDecision {
  if (event.from === context.selfUserId) return { kind: 'ignore' };
  const asks = !!event.ask || !event.forced;
  switch (event.mode) {
    case 'summon': {
      const { view, placement } = event;
      if (!view) return { kind: 'ignore' };
      if (!context.canOpen(view, event.forced))
        return { kind: 'blocked', view };
      const where = placement ? { placement } : {};
      return asks
        ? { kind: 'invite', view, ...where }
        : { kind: 'navigate', view, ...where };
    }
    case 'follow': {
      const { view, layout } = event;
      // A repeated start from the leader already followed brings their
      // current arrangement again.
      if (context.following === event.from)
        return view && (layout || context.canOpen(view, event.forced))
          ? { kind: 'follow-apply', view, layout }
          : { kind: 'ignore' };
      return asks || context.autoFollow === false
        ? { kind: 'follow-invite', leaderId: event.from, view, layout }
        : { kind: 'follow-start', leaderId: event.from, view, layout };
    }
    case 'follow.update':
      if (context.following !== event.from || !event.view)
        return { kind: 'ignore' };
      // An arrangement still mirrors what this person may open around a
      // focused surface they may not.
      return event.layout || context.canOpen(event.view, event.forced)
        ? { kind: 'follow-apply', view: event.view, layout: event.layout }
        : { kind: 'blocked', view: event.view };
    case 'follow.stop':
      // Not following (declined or broke away): the presenter stopped anyway.
      return context.following === event.from
        ? { kind: 'follow-end', leaderId: event.from }
        : { kind: 'follow-withdrawn', leaderId: event.from };
    case 'activity.close':
      return event.forced && event.view
        ? { kind: 'activity-close', view: event.view }
        : { kind: 'ignore' };
    default:
      return { kind: 'ignore' };
  }
}

/** Events not yet handled, oldest first; ids already seen are skipped. */
export function unseenNavigation<T extends { id: string }>(
  events: readonly T[] | undefined,
  seen: Set<string>
) {
  const fresh: T[] = [];
  for (const event of events ?? []) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    fresh.push(event);
  }
  return fresh;
}

/**
 * What is still worth doing, oldest first, from requests that arrived while
 * this person was on the device preview: the room admits people before they
 * press Join. A sender's newest Summon replaces their earlier ones, and one
 * whose activity closed since is dropped, as is an `over` one. A presenter
 * still leading starts once, at their latest view; one who stopped does not.
 */
export function settleHeldNavigation<T extends NavigationEvent>(
  held: readonly T[],
  over: (event: T) => boolean = () => false
): T[] {
  const kept = new Map<string, T>();
  for (const event of held) {
    const summon = `summon:${event.from}`;
    const follow = `follow:${event.from}`;
    switch (event.mode) {
      case 'summon':
        kept.delete(summon);
        kept.set(summon, event);
        break;
      case 'follow':
        kept.set(follow, event);
        break;
      case 'follow.update': {
        const start = kept.get(follow);
        // Without its start, whether the room asks first is unknown: ask.
        kept.set(follow, {
          ...(start ?? { ...event, mode: 'follow' as const, ask: true }),
          view: event.view,
          layout: event.layout,
        } as T);
        break;
      }
      case 'follow.stop':
        kept.delete(follow);
        break;
      default:
        for (const [key, entry] of kept)
          if (
            entry.mode === 'summon' &&
            entry.view &&
            event.view &&
            sameRoomView(entry.view, event.view)
          )
            kept.delete(key);
        kept.set(event.id, event);
    }
  }
  return [...kept.values()].filter(
    (event) => event.mode !== 'summon' || !over(event)
  );
}

/** Everyone resolves against the people present now, never a stale list. */
export function targetCount(
  targets: NavigationTargets,
  otherUserIds: readonly string[]
) {
  if (targets === 'everyone') return otherUserIds.length;
  return targets.filter((id) => otherUserIds.includes(id)).length;
}
