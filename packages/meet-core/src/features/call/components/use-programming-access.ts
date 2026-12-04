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
  // Viewers follow the host by default; an editor works where they choose.
  const [following, setFollowing] = useState(!capabilities.edit);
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
    // A lowered or answered hand can be raised again and toasts again.
    const open = new Set(access.requests.map((request) => request.key));
    for (const key of announced.current)
      if (!open.has(key)) announced.current.delete(key);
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
  // When a co-host loses room admin, an admin's browser asks the room to
  // re-check them so the code room drops their edit at once.
  // Someone who leaves is not a demotion, so only a co-host who is still
  // present without admin is re-checked.
  const admins = useRef<Set<string> | null>(null);
  const adminKeys = people
    .filter((person) => person.admin && !person.host)
    .map((person) => person.key)
    .join(',');
  const presentKeys = people.map((person) => person.key).join(',');
  useEffect(() => {
    const now = new Set(adminKeys ? adminKeys.split(',') : []);
    const present = new Set(presentKeys ? presentKeys.split(',') : []);
    const before = admins.current;
    admins.current = now;
    if (!before || !capabilities.admin) return;
    for (const key of before)
      if (!now.has(key) && present.has(key))
        changeRef.current({ revokeSync: key });
  }, [adminKeys, presentKeys, capabilities.admin]);
  // The first value comes from room presence, so it never toasts itself.
  const lastEdit = useRef<boolean | undefined>(undefined);
  const known = !!self;
  useEffect(() => {
    if (!known || capabilities.admin) return;
    const previous = lastEdit.current;
    lastEdit.current = capabilities.edit;
    if (previous === undefined || previous === capabilities.edit) return;
    toast.message(t(capabilities.edit ? 'granted_toast' : 'revoked_toast'));
    // A new editor stops following so the host's cursor does not move them.
    if (capabilities.edit) setFollowing(false);
  }, [known, capabilities.admin, capabilities.edit, t]);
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
