'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  confirmMeetMiraAccount,
  readRoomMiraConsent,
} from '@tuturuuu/internal-api';
import { useLocale } from 'next-intl';
import { useContext, useState } from 'react';
import { CallPanelOwnerContext } from '../call/components/resizable-call-panel';
import { roomMiraConsentKey } from '../call/components/room-mira-key';
import { useRoomMira } from '../call/components/use-room-mira';
import { useMiraWorkspaceTerms } from './mira-workspace-terms';

/** Which steps the person still has to take, fixed when first known. */
export type MiraEnablePlan = {
  /** The owner declares 18+ and accepts the current workspace terms. */
  workspace: boolean;
  /** The host turns Mira on for this meeting. */
  room: boolean;
  /** The room asks the host to confirm their account first. */
  account: boolean;
  /** Only the workspace owner, an admin or staff can allow AI; this person cannot. */
  ownerNeeded: boolean;
  /** Who is accepting for the workspace: owner, admin or staff. */
  role?: 'owner' | 'admin' | 'staff' | null;
};

/**
 * The missing steps to turn Mira on, and one action that takes them in
 * order. Each step is the existing request with its own server permission
 * check and audit: the owner-only workspace setting (18+ declaration and
 * terms version in one row), then the host's room acceptance. A retry reads
 * fresh state and repeats only what is still missing, so a failure after the
 * workspace step never repeats it or leaves a half-written record.
 */
export function useMiraEnableFlow({
  wsId,
  meetingId,
  canManage,
  workspaceBlocked,
}: {
  wsId: string;
  meetingId: string;
  /** Host or co-host here; the room acceptance re-checks it. */
  canManage: boolean;
  /** The workspace gate refused for this person's request. */
  workspaceBlocked: boolean;
}) {
  const accountId = useContext(CallPanelOwnerContext);
  const locale = useLocale();
  const client = useQueryClient();
  const key = roomMiraConsentKey(meetingId);
  const terms = useMiraWorkspaceTerms(wsId);
  const mira = useRoomMira(meetingId, accountId);
  const room = mira.data;
  const known =
    terms.state !== 'unknown' && (!canManage || !mira.loading || !!room);
  // Without a room view, Mira can only be turned on here when the room is
  // off because of the workspace step this dialog takes first.
  const roomOff = room
    ? !room.acceptance && room.canAccept
    : canManage && terms.state === 'owner';
  const live: MiraEnablePlan = {
    workspace: terms.state === 'owner',
    room: roomOff,
    account: room?.accountConfirmation === 'required',
    ownerNeeded:
      terms.state === 'read-only' && (workspaceBlocked || !mira.available),
    role: terms.role,
  };
  // Fixed once known, so the dialog keeps its copy while it closes.
  const [plan, setPlan] = useState<MiraEnablePlan | null>(null);
  if (!plan && known) setPlan(live);
  const enable = useMutation({
    mutationFn: async (onEnabled?: () => Promise<unknown>) => {
      if (terms.state === 'owner') {
        const saved = await terms.acceptAsync();
        if (!saved.attested) throw new Error('Mira terms were not accepted');
      }
      if (!plan?.room) return onEnabled?.();
      // Read the room fresh on every attempt: a repeated acceptance opens a
      // new revision and resets everyone's choice, so it must never follow
      // one that already took effect.
      await client.cancelQueries({ queryKey: key, exact: true });
      let current = await client.fetchQuery({
        queryKey: key,
        queryFn: () => readRoomMiraConsent(meetingId),
        staleTime: 0,
      });
      if (!current.available) throw new Error('Room Mira is unavailable');
      if (!current.acceptance) {
        if (!current.canAccept) throw new Error('Host permission required');
        if (current.accountConfirmation === 'required') {
          if (!accountId) throw new Error('Mira account is unavailable');
          current = await confirmMeetMiraAccount(meetingId, accountId, locale);
          client.setQueryData(key, current);
        }
        await mira.acceptance.mutateAsync('accept');
      }
      await onEnabled?.();
    },
  });
  return {
    plan: plan ?? (known ? live : null),
    /** The workspace setting could not be read; offer a retry. */
    failed: terms.failed,
    retry: terms.retry,
    /** The workspace step is saved, so only later steps remain. */
    workspaceDone: plan?.workspace === true && terms.state === 'accepted',
    enable,
  };
}
