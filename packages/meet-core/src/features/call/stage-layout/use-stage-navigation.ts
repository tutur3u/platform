'use client';

import type {
  MeetNavigationPlacement,
  MeetStageLayoutSnapshot,
} from '@tuturuuu/realtime/meet';
import { useLayoutEffect, useRef } from 'react';
import {
  canOpenRoomView,
  currentRoomView,
  type RoomViewAccess,
} from '../components/room-navigation-policy';
import { useRoomNavigation } from '../hooks/use-room-navigation';
import {
  activityOfView,
  BOARD_ACTIVITY,
  DOCUMENT_ACTIVITY,
  PROGRAMMING_ACTIVITY,
  toolActivityId,
  toolIdOf,
  viewOfActivity,
} from './activity-ids';
import { openActivities } from './layout-model';
import type { StageLayoutController } from './use-stage-layout';

/**
 * Whether a leader's activity may open for this person while mirroring. The
 * Tuturuuu Whiteboard needs an account like Co-Programming does, unless the
 * server lets guests open it (`whiteboardPolicy`).
 */
export function canMirrorActivity(
  id: string,
  access: RoomViewAccess,
  forced: boolean,
  guestBoard = false
) {
  const view = viewOfActivity(id);
  const allowed = guestBoard ? { ...access, board: true } : access;
  return !view || canOpenRoomView(view, allowed, forced);
}

/**
 * Opens an activity for a Summon: `only` shows it alone on the stage,
 * `alongside` next to what is open. This is the integration point for the
 * shared `openActivity({ id, placement })` helper of activity persistence;
 * until a caller passes it, the stage's own layout model implements it.
 */
export type OpenActivity = (request: {
  id: string;
  placement: MeetNavigationPlacement;
}) => void;

/** The arrangement that shows one activity alone, in a single pane. */
export function soloLayout(id: string): MeetStageLayoutSnapshot {
  return {
    root: { kind: 'pane', id: 'p1', tabs: [id], active: id },
    focusedPaneId: 'p1',
    maximizedPaneId: null,
  };
}

export type ActivityNavigation = {
  id: string;
  leader: string;
} & (
  | { kind: 'forced-summon' }
  | { kind: 'invited-summon' }
  | { kind: 'follow'; activityId: string }
);

/**
 * Follow & Summon over the stage. A leader shares the activity in their
 * focused pane and their whole arrangement. Following mirrors that
 * arrangement (open activities, panes, sizes, focus and a maximized pane)
 * and locks the person's own rearranging until they leave follow mode. A
 * Summon opens one activity or focuses the pane that already has it, and
 * never closes the activities they have open.
 */
export function useStageNavigation({
  room,
  stage,
  drawer,
  onDrawer,
  onBroughtIn,
  onSummoned,
  onNavigate,
  openActivity,
  access,
  ready,
  guestBoard = false,
}: {
  room: Parameters<typeof useRoomNavigation>[0]['room'];
  stage: Pick<
    StageLayoutController,
    | 'focused'
    | 'openIds'
    | 'open'
    | 'close'
    | 'isOpen'
    | 'bring'
    | 'mirror'
    | 'setLocked'
    | 'snapshot'
  >;
  drawer: string | null;
  onDrawer: (drawer: string | null) => void;
  /** A host or co-host opened a shared surface for this person. */
  onBroughtIn: () => void;
  /** A host or co-host opened this tool for the person; it is theirs this session. */
  onSummoned?: (activityId: string) => void;
  onNavigate?: (navigation: ActivityNavigation) => void;
  /** Shared activity opener; the stage's own layout model when absent. */
  openActivity?: OpenActivity;
  access: Parameters<typeof useRoomNavigation>[0]['access'];
  /**
   * The person is in the call and joining has opened what it opens. Follow &
   * Summon requests that arrive on the device preview wait for it.
   */
  ready: boolean;
  /** A guest may follow a leader onto the Tuturuuu Whiteboard. */
  guestBoard?: boolean;
}) {
  const latest = useRef(stage);
  latest.current = stage;
  const focusedActivity = useRef(stage.focused);
  focusedActivity.current = stage.focused;
  const onDrawerRef = useRef(onDrawer);
  onDrawerRef.current = onDrawer;
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const surface = {
    programming: stage.focused === PROGRAMMING_ACTIVITY,
    document: stage.focused === DOCUMENT_ACTIVITY,
    tool:
      stage.focused === BOARD_ACTIVITY ||
      stage.focused?.startsWith(toolActivityId(''))
        ? stage.focused
        : null,
    drawer,
  };
  const mirror = (layout: MeetStageLayoutSnapshot, forced: boolean) => {
    const ids = openActivities({
      root: layout.root,
      focusedPaneId: layout.focusedPaneId,
      maximizedPaneId: layout.maximizedPaneId,
      nextId: 1,
    });
    const keep = (id: string) =>
      canMirrorActivity(id, access, forced, guestBoard);
    if (forced) {
      if (
        ids.some(
          (id) =>
            id === PROGRAMMING_ACTIVITY ||
            id === DOCUMENT_ACTIVITY ||
            id === BOARD_ACTIVITY
        )
      )
        onBroughtIn();
      for (const id of ids) if (toolIdOf(id) && keep(id)) onSummoned?.(id);
    }
    return stage.mirror(layout, keep);
  };
  const openFor: OpenActivity =
    openActivity ??
    (({ id, placement }) =>
      placement === 'only'
        ? latest.current.mirror(soloLayout(id), () => true)
        : latest.current.bring(id));
  // The person's own arrangement from before following, to return to.
  const ownLayout = useRef<MeetStageLayoutSnapshot | null>(null);
  const navigation = useRoomNavigation({
    room,
    surface,
    layout: stage.snapshot,
    onFollowStart: () => {
      ownLayout.current = latest.current.snapshot;
    },
    onReturn: () => {
      const own = ownLayout.current;
      ownLayout.current = null;
      if (own) latest.current.mirror(own, () => true);
    },
    onCloseActivity: (view) => {
      const id = activityOfView(view);
      if (!id || !latest.current.isOpen(id)) return false;
      latest.current.close(id, { force: true });
      return true;
    },
    apply: (next, { forced, layout, placement, source }) => {
      const before = focusedActivity.current;
      const notify = (activityId: string) => {
        if (!source || (source.kind === 'follow' && activityId === before))
          return;
        const { id, leader, kind } = source;
        onNavigate?.(
          kind === 'follow'
            ? { id, leader, kind, activityId }
            : { id, leader, kind: forced ? 'forced-summon' : 'invited-summon' }
        );
      };
      if (layout) {
        onDrawer(next.drawer);
        const focused = mirror(layout, forced);
        // Several updates can be applied before the mirrored layout renders.
        focusedActivity.current = focused;
        const reached =
          viewOfActivity(focused) ?? ({ surface: 'stage' } as const);
        if (focused && reached.surface !== 'stage') notify(focused);
        return { reached };
      }
      if (
        forced &&
        (next.programming || next.document || next.tool === BOARD_ACTIVITY)
      )
        onBroughtIn();
      const target = next.programming
        ? PROGRAMMING_ACTIVITY
        : next.document
          ? DOCUMENT_ACTIVITY
          : next.tool;
      const drawerBefore = drawerRef.current;
      onDrawerRef.current(next.drawer);
      if (target) {
        if (forced && next.tool && next.tool !== BOARD_ACTIVITY)
          onSummoned?.(next.tool);
        // Going back returns to the activity the person was in, and closes
        // the one they were brought to if it was not open before.
        const brought = !stage.isOpen(target);
        if (placement === 'only') {
          const own = latest.current.snapshot;
          openFor({ id: target, placement });
          focusedActivity.current = target;
          notify(target);
          return {
            back: () => {
              // Only undo while the person is still on what they were shown.
              if (latest.current.focused !== target) return;
              onDrawerRef.current(drawerBefore);
              latest.current.mirror(own, () => true);
            },
          };
        }
        // Being brought somewhere is not the person's own edit, so it lands
        // even while follow mode still locks the stage.
        openFor({ id: target, placement: 'alongside' });
        focusedActivity.current = target;
        notify(target);
        return {
          back: () => {
            const now = latest.current;
            // Only undo the move while the person is still on what they were
            // brought to; after they moved on, just close what was added.
            const stillThere = now.focused === target;
            if (brought) now.close(target);
            if (!stillThere) return;
            onDrawerRef.current(drawerBefore);
            if (before && before !== target && now.isOpen(before))
              now.open(before);
          },
        };
      }
      // The stage view opens nothing: the person stays on what they have open.
      return {
        reached: currentRoomView(surface),
        ...(next.drawer !== drawerBefore
          ? { back: () => onDrawerRef.current(drawerBefore) }
          : {}),
      };
    },
    // A guest the server lets open the board may be brought to it too.
    access: guestBoard ? { ...access, board: true } : access,
    ready,
    isOpen: (view) => {
      const id = activityOfView(view);
      return !!id && latest.current.isOpen(id);
    },
  });
  const following = !!navigation.following;
  const setLocked = stage.setLocked;
  useLayoutEffect(() => setLocked(following), [following, setLocked]);
  return {
    ...navigation,
    /** Activities open on this person's stage, as Summon destinations. */
    openActivityIds: stage.openIds,
    /** Settles false when the room declined, so the caller can say so. */
    closeActivityForEveryone: async (activityId: string) => {
      const view = viewOfActivity(activityId);
      if (!view) return false;
      const accepted = await navigation.closeForEveryone(view);
      if (accepted) latest.current.close(activityId, { force: true });
      return accepted;
    },
  };
}
