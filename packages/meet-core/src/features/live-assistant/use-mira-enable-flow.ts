'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmMeetMiraAccount,
  type RoomMiraConsent,
  readMeetMiraAccountConfirmation,
  readRoomMiraConsent,
} from '@tuturuuu/internal-api';
import { useLocale } from 'next-intl';
import { useContext, useState } from 'react';
import { CallPanelOwnerContext } from '../call/components/resizable-call-panel';
import { roomMiraConsentKey } from '../call/components/room-mira-key';
import { useRoomMira } from '../call/components/use-room-mira';
import { useMeetUxV2 } from '../call/prejoin/prejoin-context';
import { useMeetCallUx } from '../call/prejoin/use-meet-call-ux';
import { useMiraWorkspaceTerms } from './mira-workspace-terms';
import { miraAccountConfirmationKey } from './use-mira-account-confirmation';

/** Which steps the person still has to take, fixed when first known. */
export type MiraEnablePlan = {
  /** The owner declares 18+ and accepts the current workspace terms. */
  workspace: boolean;
  /** The host turns Mira on for this meeting. */
  room: boolean;
  /** The room asks the host to confirm their account first. */
  account: boolean;
  /**
   * The host turns their own Mira on ("Mira for me") so the action that
   * opened the dialog, such as Start transcript, can continue. Only in the
   * account flow, whose notice the dialog shows; the tick-box flow hands the
   * choice to the Mira control instead.
   */
  self: boolean;
  /** Only the workspace owner, an admin or staff can allow AI; this person cannot. */
  ownerNeeded: boolean;
  /** Who is accepting for the workspace: owner, admin or staff. */
  role?: 'owner' | 'admin' | 'staff' | null;
};

/** The step of the enable flow that failed. */
export type MiraEnableStep =
  | 'workspace'
  | 'room'
  | 'account'
  | 'self'
  | 'start';

/** A failure tagged with the step it happened in, for an accurate message. */
export class MiraEnableStepError extends Error {
  constructor(
    readonly step: MiraEnableStep,
    readonly cause: unknown
  ) {
    super(`Mira enable failed at ${step}`);
  }
}

/** The step a failure of the enable action belongs to. */
export function miraEnableFailedStep(error: unknown): MiraEnableStep {
  return error instanceof MiraEnableStepError ? error.step : 'room';
}

async function inStep<T>(step: MiraEnableStep, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof MiraEnableStepError) throw error;
    throw new MiraEnableStepError(step, error);
  }
}

/**
 * The missing steps to turn Mira on, and one action that takes them in
 * order. Each step is the existing request with its own server permission
 * check and audit: the owner-only workspace setting (18+ declaration and
 * terms version in one row), then the host's room acceptance. A retry reads
 * fresh state and repeats only what is still missing, so a failure after the
 * workspace step never repeats it or leaves a half-written record.
 *
 * When the dialog continues another action (`continues`), the host's own
 * Mira choice is part of the same confirm: the room acceptance alone leaves
 * "Mira for me" off and the room refuses the host's transcript Allow. In the
 * account flow that choice is recorded for this person only, under the room
 * notice and About Mira lines the dialog shows, after their account
 * confirmation when the room asks for it. The tick-box flow never records it
 * here: the action ends with `self_handoff` so the person ticks the box in
 * the Mira control.
 */
export function useMiraEnableFlow({
  wsId,
  meetingId,
  canManage,
  workspaceBlocked,
  continues = false,
}: {
  wsId: string;
  meetingId: string;
  /** Host or co-host here; the room acceptance re-checks it. */
  canManage: boolean;
  /** The workspace gate refused for this person's request. */
  workspaceBlocked: boolean;
  /** The dialog continues an action that needs the host's own Mira on. */
  continues?: boolean;
}) {
  const accountId = useContext(CallPanelOwnerContext);
  const meetUxV2 = useMeetUxV2();
  const accountFlow = (view: { accountConfirmation?: unknown } | undefined) =>
    meetUxV2 && view?.accountConfirmation !== undefined;
  const callUx = useMeetCallUx();
  const locale = useLocale();
  const client = useQueryClient();
  const key = roomMiraConsentKey(meetingId);
  const terms = useMiraWorkspaceTerms(wsId);
  const mira = useRoomMira(meetingId, accountId);
  const room = mira.data;
  // When room Mira is unavailable only because workspace terms are missing,
  // read the host's account confirmation upfront so the account statement is
  // shown before the host clicks to confirm.
  const needsAccountLookup =
    callUx && !room && canManage && terms.state === 'owner' && !!accountId;
  const accountQuery = useQuery({
    queryKey: miraAccountConfirmationKey(accountId ?? ''),
    queryFn: async ({ signal }) => {
      const account = await readMeetMiraAccountConfirmation(signal);
      if (account.accountId !== accountId)
        throw new Error('Mira account changed');
      return account.confirmed;
    },
    enabled: needsAccountLookup,
    retry: false,
  });
  const known =
    terms.state !== 'unknown' &&
    (!canManage || !mira.loading || !!room) &&
    (!needsAccountLookup || !accountQuery.isPending);
  // Without a room view, Mira can only be turned on here when the room is
  // off because of the workspace step this dialog takes first.
  const roomOff = room
    ? !room.acceptance && room.canAccept
    : canManage && terms.state === 'owner';
  const accountRequired = room
    ? room.accountConfirmation === 'required'
    : needsAccountLookup && accountQuery.data !== true;
  const live: MiraEnablePlan = {
    workspace: terms.state === 'owner',
    room: roomOff,
    account: accountRequired,
    // Without a room view yet the flow is decided after the acceptance.
    self:
      continues &&
      roomOff &&
      (room ? accountFlow(room) && room.choice !== 'on' : meetUxV2),
    ownerNeeded:
      terms.state === 'read-only' && (workspaceBlocked || !mira.available),
    role: terms.role,
  };
  // Fixed once known, so the dialog keeps its copy while it closes.
  const [plan, setPlan] = useState<MiraEnablePlan | null>(null);
  if (!plan && known) setPlan(live);
  const activePlan = plan ?? live;
  const enable = useMutation({
    mutationFn: async (
      onEnabled?: () => Promise<unknown>
    ): Promise<'enabled' | 'account_statement_required' | 'self_handoff'> => {
      if (mira.availabilityRefusal?.code === 'room_mira_disabled')
        throw new MiraEnableStepError(
          'room',
          new Error('Room Mira is off in Meeting defaults')
        );
      if (terms.state === 'owner')
        await inStep('workspace', async () => {
          const saved = await terms.acceptAsync();
          if (!saved.attested) throw new Error('Mira terms were not accepted');
        });
      const finish = async () => {
        await inStep('start', async () => onEnabled?.());
        return 'enabled' as const;
      };
      if (!activePlan.room) return finish();
      // Read the room fresh on every attempt: a repeated acceptance opens a
      // new revision and resets everyone's choice, so it must never follow
      // one that already took effect.
      let current = await inStep('room', async () => {
        await client.cancelQueries({ queryKey: key, exact: true });
        const fresh = await client.fetchQuery({
          queryKey: key,
          queryFn: () => readRoomMiraConsent(meetingId),
          staleTime: 0,
        });
        if (!fresh.available) throw new Error('Room Mira is unavailable');
        return fresh;
      });
      // Before the room acceptance a failure leaves Mira off, so it reads as
      // the room step; after it, Mira is on and only this person's part is
      // missing.
      const confirmAccount = (step: MiraEnableStep) =>
        inStep(step, async () => {
          if (!accountId) throw new Error('Mira account is unavailable');
          const next = await confirmMeetMiraAccount(
            meetingId,
            accountId,
            locale
          );
          client.setQueryData(key, next);
          void client.invalidateQueries({
            queryKey: miraAccountConfirmationKey(accountId),
          });
          if (!next.available) throw new Error('Room Mira is unavailable');
          return next;
        });
      // Never record account confirmation or the host's own choice unless
      // the dialog already showed what they agree to before the click.
      const review = (missing: Partial<MiraEnablePlan>) => {
        setPlan((prev) => ({ ...(prev ?? live), ...missing }));
        return 'account_statement_required' as const;
      };
      if (!current.acceptance) {
        if (!current.canAccept)
          throw new MiraEnableStepError(
            'room',
            new Error('Host permission required')
          );
        if (current.accountConfirmation === 'required') {
          if (!activePlan.account) return review({ account: true });
          current = await confirmAccount('room');
        }
        if (!current.acceptance) {
          if (!current.canAccept)
            throw new MiraEnableStepError(
              'room',
              new Error('Host permission required')
            );
          const accepted: RoomMiraConsent | undefined = await inStep(
            'room',
            () => mira.acceptance.mutateAsync('accept')
          );
          if (accepted?.available) current = accepted;
        }
      }
      if (continues && !current.acceptance)
        // The acceptance reply carried no room view; the host's own choice
        // needs the revision it is given for.
        current = await inStep('self', async () => {
          const fresh = await client.fetchQuery({
            queryKey: key,
            queryFn: () => readRoomMiraConsent(meetingId),
            staleTime: 0,
          });
          if (!fresh.available || !fresh.acceptance)
            throw new Error('Room Mira is not on');
          return fresh;
        });
      if (continues && (current.choice !== 'on' || current.noticeStale)) {
        // The tick-box notice is not in this dialog, so its on is never
        // recorded here; the person chooses in the Mira control.
        if (!accountFlow(current)) return 'self_handoff';
        if (current.accountConfirmation === 'required') {
          if (!activePlan.account) return review({ account: true, self: true });
          current = await confirmAccount('account');
        }
        if (current.choice !== 'on' || current.noticeStale) {
          if (!activePlan.self) return review({ self: true });
          await inStep('self', async () => {
            const next = await mira.choose.mutateAsync({
              choice: 'on',
              source: 'confirm',
            });
            // The room must show this person's Mira on before the action
            // continues; a staged on that did not take effect is a failure.
            if (!next.available || next.choice !== 'on')
              throw new Error('Mira did not turn on for this person');
          });
        }
      }
      return finish();
    },
  });
  return {
    plan: plan ?? (known ? live : null),
    availabilityRefusal: mira.availabilityRefusal,
    /** The workspace setting could not be read; offer a retry. */
    failed: terms.failed,
    retry: terms.retry,
    /** The workspace step is saved, so only later steps remain. */
    workspaceDone: plan?.workspace === true && terms.state === 'accepted',
    /** The notice the host's own choice is hashed over. */
    noticeMode: mira.noticeMode,
    enable,
  };
}
