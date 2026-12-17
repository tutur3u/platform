'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type CreateMeetShortLinkPayload,
  createWorkspaceMeetingShortLink,
  getWorkspaceMeetingCallShortLinks,
  type MeetShortLink,
} from '@tuturuuu/internal-api';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { isMeetLinkExpired } from '@tuturuuu/utils/meet-short-link-policy';
import { createContext, type ReactNode, useContext, useState } from 'react';
import {
  MiraRoomVoiceProvider,
  type MiraRoomVoiceEndNotice,
  type MiraRoomVoiceSnapshot,
} from '../hooks/use-mira-room-voice';
import {
  CallPhoneHeaderProvider,
  CallPhoneHeaderSlot,
} from './call-phone-header';
import { PeopleRailHeaderSlotProvider } from './people-rail-controls';

function useShortLinks(wsId: string, meetingId: string, accountId: string) {
  const queryClient = useQueryClient();
  const queryKey = ['call-short-links', wsId, meetingId, accountId] as const;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      getWorkspaceMeetingCallShortLinks(wsId, meetingId, signal),
    retry: false,
    staleTime: 60_000,
  });
  const [selectedId, setSelectedId] = useState<string>();
  const status =
    query.error && 'status' in query.error ? query.error.status : undefined;
  const denied = status === 401 || status === 403;
  const links =
    !denied && query.data?.eligible
      ? query.data.links.filter((link) => !isMeetLinkExpired(link.expiresAt))
      : [];
  const current =
    links.find((link) => link.id === selectedId) ??
    links.find((link) => link.kind === 'generated') ??
    links[0];

  const create = useMutation<
    { link: MeetShortLink },
    Error,
    CreateMeetShortLinkPayload
  >({
    mutationFn: (payload: CreateMeetShortLinkPayload) =>
      createWorkspaceMeetingShortLink(wsId, meetingId, payload),
    retry: false,
    onSuccess: async ({ link }) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<typeof query.data>(
        queryKey,
        (state) =>
          state && {
            ...state,
            links: [link, ...state.links.filter((item) => item.id !== link.id)],
          }
      );
      setSelectedId(link.id);
    },
  });
  const [shareOpen, setShareOpen] = useState(false);
  return {
    canCreate: !!query.data?.canCreate,
    create,
    current,
    denied,
    query,
    shareOpen,
    setShareOpen,
  };
}

type CallShortLinks = ReturnType<typeof useShortLinks>;
const ShortLinksContext = createContext<CallShortLinks | null>(null);

export function useCallShortLinks() {
  return useContext(ShortLinksContext);
}

export function useCallShortJoinLink(): MeetShortLink | undefined {
  return useCallShortLinks()?.current;
}

function CallShortLinksProvider({
  wsId,
  meetingId,
  accountId,
  children,
}: {
  wsId: string;
  meetingId: string;
  accountId: string;
  children: ReactNode;
}) {
  const value = useShortLinks(wsId, meetingId, accountId);
  return (
    <ShortLinksContext.Provider value={value}>
      {children}
    </ShortLinksContext.Provider>
  );
}

export function CallShareFrame({
  wsId,
  meetingId,
  accountId,
  canReadWorkspace,
  miraVoice,
  miraVoiceEnd,
  children,
}: {
  wsId: string;
  meetingId: string;
  accountId: string;
  canReadWorkspace: boolean;
  miraVoice?: MiraRoomVoiceSnapshot | null;
  miraVoiceEnd?: MiraRoomVoiceEndNotice;
  children: ReactNode;
}) {
  const inner = (
    <PeopleRailHeaderSlotProvider>
      <CallPhoneHeaderProvider>
        <div className="flex h-dvh flex-col bg-background [html[data-stage-fullscreen]_&>header]:hidden">
          <CallPhoneHeaderSlot />
          {children}
        </div>
      </CallPhoneHeaderProvider>
    </PeopleRailHeaderSlotProvider>
  );
  const frame =
    miraVoice !== undefined ? (
      <MiraRoomVoiceProvider
        meetingId={meetingId}
        accountId={accountId}
        voice={miraVoice}
        endNotice={miraVoiceEnd}
      >
        {inner}
      </MiraRoomVoiceProvider>
    ) : (
      inner
    );
  if (MEETING_APP !== 'meet' || !canReadWorkspace) return frame;
  return (
    <CallShortLinksProvider
      key={JSON.stringify([wsId, meetingId, accountId])}
      wsId={wsId}
      meetingId={meetingId}
      accountId={accountId}
    >
      {frame}
    </CallShortLinksProvider>
  );
}
