'use client';

import { Loader2 } from '@tuturuuu/icons';
import { CalendarClock } from '@tuturuuu/icons/lucide-static';
import { Button } from '@tuturuuu/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useViewerTimeZone } from './meeting-time';
import type { MeetingManagement, OlderMeetings } from './types';
import {
  type AllMeetingsTab,
  groupMeetingsByWorkspace,
  type MeetingWorkspace,
  type WorkspaceMeeting,
} from './workspace-groups';
import {
  useWorkspaceLabel,
  WorkspaceMeetingsSection,
} from './workspace-meetings-section';

const ALL_WORKSPACES = 'all';

export type AllMeetingsState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | {
      kind: 'ready';
      entries: WorkspaceMeeting[];
      more: OlderMeetings;
      evaluatedAt: string;
    };

interface AllMeetingsHomeProps {
  state: AllMeetingsState;
  tab: AllMeetingsTab;
  onTabChange: (tab: AllMeetingsTab) => void;
  /** The workspace the list is narrowed to; null shows every workspace. */
  workspaceId: string | null;
  onWorkspaceChange: (workspaceId: string | null) => void;
  accountId: string;
  management: MeetingManagement;
  onRetry: () => void;
  onLoadMore: () => void;
  /** Opens the schedule dialog; absent when the viewer cannot create meetings. */
  onSchedule?: () => void;
}

/**
 * Meetings of every workspace the viewer belongs to: Upcoming or Past, grouped
 * by workspace with Personal first. Workspaces without meetings are hidden.
 */
export function AllMeetingsHome(props: AllMeetingsHomeProps) {
  const t = useTranslations('meet.meetings');
  const commonT = useTranslations('common');
  const { state } = props;
  const workspaces = listWorkspaces(state, props.tab);
  // A selection that no longer has meetings, or that cannot be changed because
  // the select is hidden, never filters the list.
  const workspaceId =
    workspaces.length > 1 &&
    workspaces.some((workspace) => workspace.id === props.workspaceId)
      ? props.workspaceId
      : null;
  return (
    <div className="space-y-6">
      <Controls {...props} workspaceId={workspaceId} workspaces={workspaces} />
      {state.kind === 'loading' && (
        <div
          aria-busy
          className="divide-y overflow-hidden rounded-xl border bg-card"
        >
          {[0, 1, 2].map((row) => (
            <div className="space-y-2 px-4 py-4 md:px-5" key={row}>
              <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/4 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>
      )}
      {state.kind === 'error' && (
        <div
          className="flex flex-col items-center gap-3 rounded-xl border bg-card px-4 py-8 text-center text-sm"
          role="alert"
        >
          {t('load_failed')}
          <Button onClick={props.onRetry} size="sm" variant="outline">
            {commonT('refresh')}
          </Button>
        </div>
      )}
      {state.kind === 'ready' && (
        <ReadyList {...props} state={state} workspaceId={workspaceId} />
      )}
    </div>
  );
}

function listWorkspaces(state: AllMeetingsState, tab: AllMeetingsTab) {
  return state.kind === 'ready'
    ? groupMeetingsByWorkspace(state.entries, tab).map(
        (group) => group.workspace
      )
    : [];
}

function Controls({
  tab,
  onTabChange,
  workspaceId,
  workspaces,
  onWorkspaceChange,
}: AllMeetingsHomeProps & { workspaces: MeetingWorkspace[] }) {
  const t = useTranslations('meet.meetings');
  const labelOf = useWorkspaceLabel();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ToggleGroup
        aria-label={t('tab_label')}
        className="w-fit gap-0.5 bg-muted p-0.5"
        onValueChange={(value) => {
          if (value === 'upcoming' || value === 'past') onTabChange(value);
        }}
        size="sm"
        type="single"
        value={tab}
        variant="default"
      >
        <ToggleGroupItem className="px-3" value="upcoming">
          {t('section_upcoming')}
        </ToggleGroupItem>
        <ToggleGroupItem className="px-3" value="past">
          {t('section_past')}
        </ToggleGroupItem>
      </ToggleGroup>
      {workspaces.length > 1 && (
        <div className="w-full md:w-64">
          <Select
            onValueChange={(value) =>
              onWorkspaceChange(value === ALL_WORKSPACES ? null : value)
            }
            value={workspaceId ?? ALL_WORKSPACES}
          >
            <SelectTrigger aria-label={t('workspace_filter_label')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_WORKSPACES}>
                {t('workspace_filter_all')}
              </SelectItem>
              {workspaces.map((workspace) => (
                <SelectItem key={workspace.id} value={workspace.id}>
                  {labelOf(workspace)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}

function ReadyList({
  state,
  tab,
  workspaceId,
  accountId,
  management,
  onLoadMore,
  onSchedule,
}: AllMeetingsHomeProps & {
  state: Extract<AllMeetingsState, { kind: 'ready' }>;
}) {
  const t = useTranslations('meet.meetings');
  const timeZone = useViewerTimeZone({ source: 'browser', timeZone: null });
  const groups = groupMeetingsByWorkspace(state.entries, tab, workspaceId);
  return (
    <>
      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card px-4 py-6 text-center md:px-5">
          <p className="text-muted-foreground text-sm">
            {tab === 'upcoming' ? t('upcoming_empty') : t('past_empty')}
          </p>
          {tab === 'upcoming' && onSchedule && (
            <Button onClick={onSchedule} size="sm" variant="outline">
              <CalendarClock aria-hidden className="size-4" />
              {t('schedule')}
            </Button>
          )}
        </div>
      ) : (
        groups.map((group) => (
          <WorkspaceMeetingsSection
            accountId={accountId}
            group={group}
            key={group.workspace.id}
            management={management}
            now={state.evaluatedAt}
            tab={tab}
            timeZone={timeZone}
          />
        ))
      )}
      {state.more.kind !== 'complete' && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-muted-foreground text-sm">
          {state.more.kind === 'failed' && (
            <span role="alert">{t('load_older_failed')}</span>
          )}
          <Button
            aria-busy={state.more.kind === 'loading'}
            disabled={state.more.kind === 'loading'}
            onClick={onLoadMore}
            size="sm"
            variant="ghost"
          >
            {state.more.kind === 'loading' && (
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            )}
            {t('load_more')}
          </Button>
        </div>
      )}
    </>
  );
}
