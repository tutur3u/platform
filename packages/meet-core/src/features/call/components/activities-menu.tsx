'use client';
import {
  CodeXml,
  FileText,
  LayoutGrid,
  PenTool,
  Presentation,
  Timer,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogTrigger } from '@tuturuuu/ui/dialog';
import { SettingsDialogFocusContext } from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { parseAsString, useQueryState } from 'nuqs';
import { useEffect, useRef, useState } from 'react';
import { useLiveActivities } from '../hooks/use-live-activities';
import { useMeetCallUx } from '../prejoin/use-meet-call-ux';
import {
  BOARD_ACTIVITY,
  CLASSROOM_ACTIVITIES,
  DOCUMENT_ACTIVITY,
  PROGRAMMING_ACTIVITY,
  toolActivityId,
  toolIdOf,
} from '../stage-layout/activity-ids';
import { MERGED_TILE_ID } from '../stage-layout/merged-activities';
import {
  ActivityDockPresence,
  type ActivityPresencePerson,
} from '../stage-layout/activity-presence';
import { useActivitiesRequest } from '../stage-layout/activities-request';
import { focusAfterClose } from './more-focus';
import { findMeetTool, type MeetToolDefinition } from '../tools/registry';
import { ActivitiesDialog } from './activities-dialog';
import { mergeActivityTiles } from './activities-merge';
import type { ActivityNavigation } from './activity-launch-control';
import {
  ActivitiesNavigationContext,
  type ActivityPlacementControl,
  type ActivityTile,
} from './activities-pages';
import type { ActivityEntry } from './call-activities';
import { liveActivityTiles } from './live-activities-section';
import { withLiveTiles } from './live-activity-tiles';
import { controlPillClass } from './control-button';

export type { ActivityTile } from './activities-pages';

/** A dialog page listed with the activities, such as the room timer. */
export type ActivityPage = Omit<ActivityTile, 'open' | 'page'> & {
  page: NonNullable<ActivityTile['page']>;
};

/**
 * The labeled Activities entry in the root bar. It opens the Activities
 * dialog: Co-Programming and the live document, every registered tool, the
 * room's extra entries and dialog pages, grouped like Settings. Showcase
 * viewers see the same list as a preview with a feedback shortcut instead of
 * launch actions.
 */
export function ActivitiesMenu({
  tools,
  openToolIds,
  onTool,
  collaboration,
  board,
  extra = [],
  pages = [],
  preview,
  navigationAllowed = false,
  navigation,
  penBoardFirst = false,
  dockPresence = [],
  placementPreference,
  boardHeld = false,
  toolsHeld = false,
}: {
  tools: readonly MeetToolDefinition[];
  /** Ids of the tools open on the stage. */
  openToolIds: readonly string[];
  onTool: (id: string) => void;
  /** Classroom tools and in-call forms, when the room has them. */
  extra?: readonly ActivityEntry[];
  /** Pages that render inside the dialog, such as Timer and Room activities. */
  pages?: readonly ActivityPage[];
  collaboration?: {
    programming: { active: boolean; toggle: () => void };
    document: { active: boolean; toggle: () => void };
    board?: { active: boolean; toggle: () => void };
  };
  /**
   * The Tuturuuu Whiteboard for someone who may not use the room's tools: a
   * member, or a guest while the guest switch is on (`whiteboardPolicy`
   * `boardEntry`), so they reach the host's board.
   */
  board?: { active: boolean; toggle: () => void };
  preview?: { onFeedback: () => void };
  /** Whether this person may lead and summon (`nav.allowed`). */
  navigationAllowed?: boolean;
  navigation?: ActivityNavigation;
  /** Meet UX v2: the Whiteboard opens the pen board (`whiteboardPolicy`). */
  penBoardFirst?: boolean;
  /** Compact presence indicator for participants currently inside activities. */
  dockPresence?: readonly ActivityPresencePerson[];
  /** Session preference for opening a new activity while others are open. */
  placementPreference?: ActivityPlacementControl;
  /**
   * Meet UX v2 holds the Whiteboard back from this person: they are outside
   * the workspace while the guest whiteboard switch is off. It is listed with
   * that reason instead of disappearing.
   */
  boardHeld?: boolean;
  /** The room keeps its tools to hosts and this person is not one. */
  toolsHeld?: boolean;
}) {
  const t = useTranslations('meet.call.activities');
  const programmingT = useTranslations('programmingPlayground');
  const collaborationT = useTranslations('meet.collaboration');
  const all = useTranslations();
  const merged = useMeetCallUx();
  const liveActivities = useLiveActivities();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const onCloseAutoFocus = (event: Event) => {
    const next = afterClose.current;
    afterClose.current = undefined;
    // Below `lg` the trigger is hidden and the dialog opens from More.
    const target = focusAfterClose(trigger.current);
    if (!next && target === trigger.current) return;
    event.preventDefault();
    target?.focus();
    next?.();
  };
  // The stage can ask for the dialog (its phone switcher lists "Open another
  // activity"); a new request opens it.
  const request = useActivitiesRequest();
  const [handled, setHandled] = useState(request?.count ?? 0);
  const [persistedTab, setPersistedTab] = useQueryState(
    'activitiesTab',
    parseAsString.withOptions({
      history: 'replace',
      shallow: true,
      scroll: false,
    })
  );
  // Closing clears the tab, so the dock and presence-roster entries each
  // open on the overview instead of the other's last page.
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) void setPersistedTab(null);
  };
  const toolLabel = (tool: MeetToolDefinition) =>
    all.has(tool.label) ? all(tool.label) : tool.label;
  const describe = (id: string) =>
    t.has(`descriptions.${id}`) ? t(`descriptions.${id}`) : undefined;
  const boardAction = collaboration?.board ?? board;
  const entries: ActivityTile[] = [
    ...(collaboration || preview
      ? [
          {
            id: 'programming',
            stageId: PROGRAMMING_ACTIVITY,
            label: programmingT('coding'),
            icon: CodeXml,
            active: !!collaboration?.programming.active,
            open: collaboration?.programming.toggle,
          },
          {
            id: 'document',
            stageId: DOCUMENT_ACTIVITY,
            label: collaborationT('document'),
            icon: FileText,
            active: !!collaboration?.document.active,
            open: collaboration?.document.toggle,
          },
        ]
      : []),
    ...(boardAction
      ? [
          {
            id: 'board',
            stageId: BOARD_ACTIVITY,
            label: collaborationT('board'),
            icon: Presentation,
            active: boardAction.active,
            open: boardAction.toggle,
          },
        ]
      : []),
    ...tools.map((tool) => ({
      id: tool.id,
      stageId: toolActivityId(tool.id),
      label: toolLabel(tool),
      icon: tool.icon,
      active: openToolIds.includes(tool.id),
      open: preview ? undefined : () => onTool(tool.id),
    })),
    ...extra.map((entry) => ({
      id: entry.id,
      stageId: CLASSROOM_ACTIVITIES.find((id) => id === entry.id),
      label: entry.label,
      icon: entry.icon,
      active: entry.active,
      // Classroom tools and forms keep their own access rules, so a showcase
      // preview never locks them.
      open: entry.toggle,
    })),
    ...pages,
  ];
  // Meet UX v2 lists one Whiteboard and one Timer; older kinds still open.
  const mergedCopy = {
    whiteboard: {
      label: t('merged.whiteboard'),
      description: t('merged.whiteboard_description'),
      icon: PenTool,
    },
    timer: {
      label: t('merged.timer'),
      description: t('merged.timer_description'),
      icon: Timer,
    },
  };
  const catalog = merged
    ? mergeActivityTiles(entries, mergedCopy, { penBoardFirst })
    : entries;
  // Live entries and granted kinds stay listed where the room hides its tools.
  const listed = withLiveTiles(catalog, liveActivities, (stageId) => {
    const toolId = toolIdOf(stageId);
    if (toolId) {
      const tool = findMeetTool(toolId);
      return (
        tool && {
          label: toolLabel(tool),
          icon: tool.icon,
          active: openToolIds.includes(tool.id),
          open: () => onTool(tool.id),
        }
      );
    }
    if (stageId === BOARD_ACTIVITY)
      return {
        label: collaborationT('board'),
        icon: Presentation,
        active: !!boardAction?.active,
        open: boardAction?.toggle,
      };
    if (stageId === PROGRAMMING_ACTIVITY)
      return {
        label: programmingT('coding'),
        icon: CodeXml,
        active: !!collaboration?.programming.active,
        open: collaboration?.programming.toggle,
      };
    if (stageId === DOCUMENT_ACTIVITY)
      return {
        label: collaborationT('document'),
        icon: FileText,
        active: !!collaboration?.document.active,
        open: collaboration?.document.toggle,
      };
    return undefined;
  });
  const heldBoard: ActivityTile[] =
    merged &&
    boardHeld &&
    !listed.some(
      (tile) => tile.id === MERGED_TILE_ID.whiteboard || tile.id === 'board'
    )
      ? [
          {
            id: MERGED_TILE_ID.whiteboard,
            stageId: BOARD_ACTIVITY,
            ...mergedCopy.whiteboard,
            active: false,
            unavailable: t('unavailable.whiteboard_guests'),
          },
        ]
      : [];
  const tiles = [...listed, ...heldBoard].map((tile) => ({
    ...tile,
    description: tile.description ?? describe(tile.id),
  }));
  const heldReason = toolsHeld ? t('unavailable.hosts_only') : undefined;
  const register = request?.register;
  // A person the room holds back still gets the menu, to read why.
  const hasTiles = tiles.length > 0 || !!heldReason;
  useEffect(() => (hasTiles ? register?.() : undefined), [hasTiles, register]);
  // A request counts only while this menu has something to show.
  if (request && request.count !== handled) {
    setHandled(request.count);
    if (hasTiles) setOpen(true);
  }
  if (!hasTiles) return null;
  // Counts what is live and listed for this person where the room lists live
  // activities, else the activities open for this person.
  const openCount = liveActivities
    ? liveActivityTiles(liveActivities.live, tiles).length
    : tiles.filter((tile) => tile.active).length;
  const label = openCount
    ? t('button_open', { count: openCount })
    : t('button');
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <Button
              ref={trigger}
              aria-label={label}
              className={cn(
                controlPillClass,
                // A round control; the call bar's caption names it. It grows
                // to hold the avatars of people in an activity.
                dockPresence.length > 0 ? 'min-w-11 gap-1.5 px-2' : 'w-11 px-0',
                openCount > 0 && 'border-success/50 bg-success/10'
              )}
              type="button"
              variant="ghost"
            >
              <LayoutGrid className="size-5" />
              <ActivityDockPresence people={dockPresence} />
              {openCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 grid min-w-4 place-items-center rounded-full bg-success px-1 font-medium text-[0.6rem] text-background"
                >
                  {openCount}
                </span>
              )}
            </Button>
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      {open && (
        <ActivitiesNavigationContext.Provider
          value={{
            legacyAllowed: !navigation && navigationAllowed,
            navigation: navigation && {
              ...navigation,
              openPanel: (view) => navigation.openPanel(view, trigger.current),
            },
          }}
        >
          <SettingsDialogFocusContext.Provider value={onCloseAutoFocus}>
            <ActivitiesDialog
              tiles={tiles}
              persistedTab={persistedTab}
              setPersistedTab={setPersistedTab}
              onClose={(next) => {
                afterClose.current = next;
                changeOpen(false);
              }}
              onReveal={navigation?.reveal}
              onRevealForRoom={navigation?.revealForRoom}
              placementPreference={placementPreference}
              heldReason={heldReason}
              onFeedback={
                preview
                  ? () => {
                      preview.onFeedback();
                      changeOpen(false);
                    }
                  : undefined
              }
            />
          </SettingsDialogFocusContext.Provider>
        </ActivitiesNavigationContext.Provider>
      )}
    </Dialog>
  );
}
