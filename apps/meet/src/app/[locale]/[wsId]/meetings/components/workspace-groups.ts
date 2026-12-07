import { meetingStart } from './section-rules';
import type { ScheduledMeeting } from './types';

export type AllMeetingsTab = 'upcoming' | 'past';

export interface MeetingWorkspace {
  id: string;
  name: string | null;
  personal: boolean;
  avatarUrl: string | null;
}

export interface WorkspaceMeetingGroup {
  workspace: MeetingWorkspace;
  meetings: ScheduledMeeting[];
}

export interface WorkspaceMeeting {
  workspace: MeetingWorkspace;
  meeting: ScheduledMeeting;
}

function startMs(meeting: ScheduledMeeting) {
  const start = meetingStart(meeting);
  return start === null ? null : Date.parse(start);
}

/**
 * Meetings grouped by owning workspace: Personal first, then the others by
 * their next start (upcoming) or most recent start (past). Workspaces without
 * meetings never appear, and `workspaceId` narrows to one workspace. Within a
 * group the input order is kept.
 */
export function groupMeetingsByWorkspace(
  entries: WorkspaceMeeting[],
  tab: AllMeetingsTab,
  workspaceId: string | null = null
): WorkspaceMeetingGroup[] {
  const groups = new Map<string, WorkspaceMeetingGroup>();
  for (const { workspace, meeting } of entries) {
    if (workspaceId !== null && workspace.id !== workspaceId) continue;
    const group = groups.get(workspace.id);
    if (group) group.meetings.push(meeting);
    else groups.set(workspace.id, { meetings: [meeting], workspace });
  }
  const anchor = (group: WorkspaceMeetingGroup) => {
    const starts = group.meetings
      .map(startMs)
      .filter((value): value is number => value !== null);
    if (starts.length === 0) return null;
    return tab === 'upcoming' ? Math.min(...starts) : Math.max(...starts);
  };
  const direction = tab === 'upcoming' ? 1 : -1;
  return [...groups.values()].sort((a, b) => {
    if (a.workspace.personal !== b.workspace.personal)
      return a.workspace.personal ? -1 : 1;
    const left = anchor(a);
    const right = anchor(b);
    if (left !== right) {
      if (left === null) return 1;
      if (right === null) return -1;
      return (left - right) * direction;
    }
    return (a.workspace.name ?? '').localeCompare(b.workspace.name ?? '');
  });
}
