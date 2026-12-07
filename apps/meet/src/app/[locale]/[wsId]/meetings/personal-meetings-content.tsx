'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { MeetingEntry } from '@/features/call/components/meeting-entry';
import {
  AllMeetingsHome,
  type AllMeetingsState,
} from './components/all-meetings-home';
import {
  type ManageTarget,
  MeetingManageDialogs,
} from './components/meeting-manage-dialogs';
import type { MeetingManagement } from './components/types';
import {
  allMeetingsQueryPrefix,
  useAllMeetingPages,
} from './components/use-all-meeting-pages';
import type { AllMeetingsTab } from './components/workspace-groups';

interface PersonalMeetingsContentProps {
  accountId: string;
  canCreate: boolean;
  /** The host's display name, for an instant meeting's default title. */
  hostName?: string;
  /** Set when New meeting opens the pre-join stage before the room exists. */
  instantLobby?: { displayName: string; avatarUrl?: string };
  /** The personal workspace, where new meetings are created. */
  wsId: string;
}

/**
 * The personal workspace's meetings home: meetings of every workspace the
 * viewer belongs to. New meetings are still created in the personal workspace;
 * edit and delete act on each row's own workspace.
 */
export function PersonalMeetingsContent({
  accountId,
  canCreate,
  hostName,
  instantLobby,
  wsId,
}: PersonalMeetingsContentProps) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AllMeetingsTab>('upcoming');
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [target, setTarget] = useState<ManageTarget>({ kind: 'none' });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const { entries, more, query } = useAllMeetingPages({ accountId, tab });

  const state: AllMeetingsState = entries
    ? {
        entries,
        evaluatedAt: new Date(query.dataUpdatedAt).toISOString(),
        kind: 'ready',
        more,
      }
    : query.isError
      ? { kind: 'error' }
      : { kind: 'loading' };

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: allMeetingsQueryPrefix(accountId),
    });

  const management: MeetingManagement = {
    onDelete: (meeting) => setTarget({ kind: 'delete', meeting }),
    onEdit: (meeting) => setTarget({ kind: 'edit', meeting }),
  };

  return (
    <>
      <div className="space-y-8">
        <MeetingEntry
          canCreate={canCreate}
          hostName={hostName}
          instantLobby={instantLobby}
          onCreated={() => void refresh()}
          onScheduleOpenChange={setScheduleOpen}
          scheduleOpen={scheduleOpen}
          wsId={wsId}
        />
        <AllMeetingsHome
          accountId={accountId}
          management={management}
          onLoadMore={() => void query.fetchNextPage()}
          onRetry={() => void query.refetch()}
          onSchedule={canCreate ? () => setScheduleOpen(true) : undefined}
          onTabChange={(next) => {
            setTab(next);
            setWorkspaceId(null);
          }}
          onWorkspaceChange={setWorkspaceId}
          state={state}
          tab={tab}
          workspaceId={workspaceId}
        />
      </div>
      <MeetingManageDialogs
        onChanged={() => void refresh()}
        onClose={() => setTarget({ kind: 'none' })}
        target={target}
        wsId={wsId}
      />
    </>
  );
}
