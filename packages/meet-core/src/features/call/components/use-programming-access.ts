'use client';
import { useMutation } from '@tanstack/react-query';
import {
  type MeetProgrammingAccessChange,
  requestMeetProgrammingEdit,
  setMeetProgrammingAccess,
} from '@tuturuuu/internal-api';
import type {
  MeetRealtimePresence,
  MeetingProgramming,
  ProgrammingAccess,
  ProgrammingCapabilities,
} from '@tuturuuu/realtime/meet';
import { DEFAULT_PROGRAMMING_ACCESS } from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CODE_FONT_SIZES,
  coprogrammingAccessKey,
  coprogrammingRole,
  coprogrammingRoster,
} from '../lib/programming-access-view';
import type { CoprogrammingRun } from './programming-run-history';

/** What the call already knows about the room, for live permission changes. */
export type CoprogrammingRoom = {
  participants: Record<string, MeetRealtimePresence>;
  selfUserId: string | null;
  access: ProgrammingAccess | undefined;
};

const FONT_KEY = 'meet-coprogramming-font-size';
const HISTORY_LIMIT = 10;

function storedFontSize() {
  try {
    const value = Number(globalThis.localStorage?.getItem(FONT_KEY));
    return (CODE_FONT_SIZES as readonly number[]).includes(value) ? value : 13;
  } catch {
    return 13;
  }
}

export const meetProgrammingAccessApi = {
  set: setMeetProgrammingAccess,
  request: requestMeetProgrammingEdit,
};

export function useProgrammingAccess({
  meetingId,
  canManage,
  room,
  joined,
  selection,
  api = meetProgrammingAccessApi,
}: {
  meetingId: string;
  canManage: boolean;
  room?: CoprogrammingRoom;
  /** Capabilities from the last join, for surfaces without a live room. */
  joined?: ProgrammingCapabilities;
  selection: MeetingProgramming | null;
  api?: typeof meetProgrammingAccessApi;
}) {
  const t = useTranslations('meet.coprogramming');
  const access = room?.access ?? DEFAULT_PROGRAMMING_ACCESS;
  const people = useMemo(
    () =>
      room
        ? coprogrammingRoster(room.participants, room.access, room.selfUserId)
        : [],
    [room]
  );
  const self = people.find((person) => person.self);
  const capabilities: ProgrammingCapabilities = self
    ? {
        admin: self.admin,
        edit: self.edit,
        run: self.run,
        cursors: self.edit || access.everyoneCursors,
        requested: self.requested,
      }
    : (joined ?? {
        admin: canManage,
        edit: canManage,
        run: canManage,
        cursors: canManage,
        requested: false,
      });
  const role = coprogrammingRole(capabilities);
  const change = useMutation({
    mutationFn: (next: MeetProgrammingAccessChange) => api.set(meetingId, next),
    onError: () => toast.error(t('change_failed')),
  });
  const raise = useMutation({
    mutationFn: (value: boolean) => api.request(meetingId, value),
    onError: () => toast.error(t('request_failed')),
  });
  const [following, setFollowing] = useState(!capabilities.admin);
  const [fontSize, setFontSizeState] = useState(storedFontSize);
  const setFontSize = (value: number) => {
    setFontSizeState(value);
    try {
      globalThis.localStorage?.setItem(FONT_KEY, String(value));
    } catch {
      // Private windows keep the size for this session only.
    }
  };
  const [hint, setHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showHint = () => {
    setHint(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(false), 4000);
  };
  useEffect(
    () => () => {
      if (hintTimer.current) clearTimeout(hintTimer.current);
    },
    []
  );
  // Raised hands reach room admins as a toast they can answer in place.
  const announced = useRef(new Set<string>());
  const changeRef = useRef(change.mutate);
  changeRef.current = change.mutate;
  useEffect(() => {
    if (!capabilities.admin) return;
    for (const request of access.requests) {
      if (announced.current.has(request.key)) continue;
      announced.current.add(request.key);
      toast.message(t('request_toast', { name: request.name }), {
        duration: 20_000,
        action: {
          label: t('approve'),
          onClick: () =>
            changeRef.current({ request: { key: request.key, approve: true } }),
        },
        cancel: {
          label: t('deny'),
          onClick: () =>
            changeRef.current({
              request: { key: request.key, approve: false },
            }),
        },
      });
    }
  }, [access.requests, capabilities.admin, t]);
  // A viewer hears when a host lets them edit or takes it back.
  const lastEdit = useRef(capabilities.edit);
  useEffect(() => {
    if (capabilities.admin || lastEdit.current === capabilities.edit) return;
    lastEdit.current = capabilities.edit;
    toast.message(t(capabilities.edit ? 'granted_toast' : 'revoked_toast'));
  }, [capabilities.admin, capabilities.edit, t]);
  // The room shares each new Run; this keeps the last few for this session.
  const [runs, setRuns] = useState<CoprogrammingRun[]>([]);
  const runId = selection?.runId;
  const runStartedAt = selection?.runStartedAt;
  useEffect(() => {
    if (!runId) return;
    setRuns((previous) =>
      previous.some((run) => run.runId === runId)
        ? previous
        : [{ runId, startedAt: runStartedAt ?? Date.now() }, ...previous].slice(
            0,
            HISTORY_LIMIT
          )
    );
  }, [runId, runStartedAt]);
  return {
    access,
    people,
    capabilities,
    role,
    permissionsKey: coprogrammingAccessKey(capabilities),
    pending: change.isPending || raise.isPending,
    change: change.mutate,
    raise: raise.mutate,
    following,
    setFollowing,
    fontSize,
    setFontSize,
    hint,
    showHint,
    runs,
  };
}
