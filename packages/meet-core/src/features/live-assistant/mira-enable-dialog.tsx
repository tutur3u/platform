'use client';

import type { MeetAiState } from '@tuturuuu/internal-api';
import { Dialog } from '@tuturuuu/ui/dialog';
import { useEffect, useRef, useState } from 'react';
import { MiraEnableDialogContent } from './mira-enable-dialog-content';
import {
  clearMiraEnableRequest,
  registerMiraEnableHost,
  useMiraEnableRequest,
} from './mira-enable-request';
import { useMiraWorkspaceTerms } from './mira-workspace-terms';

const storageKey = (meetingId: string) =>
  `meet-mira-terms-declined:${meetingId}`;

function readDeclined(meetingId: string) {
  try {
    return window.sessionStorage.getItem(storageKey(meetingId)) === '1';
  } catch {
    return false;
  }
}

function rememberDeclined(meetingId: string) {
  try {
    window.sessionStorage.setItem(storageKey(meetingId), '1');
  } catch {
    // The choice still holds for this page.
  }
}

/** True while meeting AI is off only because the workspace terms are missing. */
export function needsMiraWorkspaceTerms(data: MeetAiState | undefined) {
  return data?.available === false && data.unavailableReason === 'audience';
}

/**
 * The call's one Mira enable dialog. It asks once per meeting when meeting
 * AI is off because the workspace has not accepted the current Mira terms,
 * and opens whenever a surface requests Mira while a step is missing (Start
 * transcript, a refused Mira request). It shows only the missing steps;
 * people who cannot take them learn who can. Declining the automatic prompt
 * keeps it closed for the rest of the meeting. Mount it keyed by meeting.
 */
export function MiraEnableDialog({
  wsId,
  meetingId,
  data,
  canManage,
}: {
  wsId: string;
  meetingId: string;
  data: MeetAiState | undefined;
  canManage: boolean;
}) {
  const blocked = needsMiraWorkspaceTerms(data);
  const pending = useMiraEnableRequest();
  const request =
    pending && (!pending.meetingId || pending.meetingId === meetingId)
      ? pending
      : null;
  // True while the dialog's action runs; closing then would orphan it.
  const busy = useRef(false);
  useEffect(() => registerMiraEnableHost(), []);
  const terms = useMiraWorkspaceTerms(blocked ? wsId : undefined);
  const [declined, setDeclined] = useState(() => readDeclined(meetingId));
  const prompt =
    blocked &&
    !declined &&
    (terms.state === 'owner' || (terms.state === 'read-only' && canManage));
  // Once shown, the prompt stays until the person closes it, even when a
  // step it took (the workspace acceptance) clears the reason it opened.
  const [held, setHeld] = useState(false);
  if (prompt && !held) setHeld(true);
  const open = !!request || held;
  // Any close ends both the request and the automatic prompt, so the
  // dialog never reopens with steps that were just taken.
  const close = (decline: boolean) => {
    if (decline && held) rememberDeclined(meetingId);
    if (request) clearMiraEnableRequest();
    setDeclined(true);
    setHeld(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy.current) close(true);
      }}
    >
      {open && (
        <MiraEnableDialogContent
          // A new request asks again with its own steps.
          key={request ? `request:${request.reason}` : 'prompt'}
          wsId={wsId}
          meetingId={meetingId}
          canManage={canManage}
          workspaceBlocked={blocked || request?.reason === 'workspace'}
          onEnabled={request?.onEnabled}
          forSelf={request?.forSelf === true}
          onSelfNeeded={request?.onSelfNeeded}
          busyRef={busy}
          onDecline={() => close(true)}
          onDone={() => close(false)}
        />
      )}
    </Dialog>
  );
}
