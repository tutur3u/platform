'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { rememberRoomMiraNotice } from './room-mira-room-notice';
import type { useRoomMira } from './use-room-mira';

const prompted = new Set<string>();

function promptKey(meetingId: string) {
  return 'mira-choice-prompt:' + meetingId;
}

function rememberedPrompt(meetingId: string) {
  try {
    return sessionStorage.getItem(promptKey(meetingId)) === '1';
  } catch {
    return false;
  }
}

function rememberPrompt(meetingId: string) {
  try {
    sessionStorage.setItem(promptKey(meetingId), '1');
  } catch {
    // The in-memory record still covers this tab.
  }
}

/**
 * Asks a confirmed account to choose Mira for this meeting. An account
 * confirmation never turns Mira on: nothing a participant says or writes is
 * read until they turn it on themselves under the room notice. The prompt is
 * a non-modal notice, once per meeting in a browser session, whose action
 * opens the Mira control with the notice and the personal switch.
 */
export function useMiraChoicePrompt({
  meetingId,
  accountId,
  mira,
  deferred,
  onChoose,
}: {
  meetingId: string;
  accountId?: string;
  mira: ReturnType<typeof useRoomMira>;
  deferred: boolean;
  onChoose: () => void;
}) {
  const t = useTranslations('meet.mira_consent');
  const { data } = mira;
  const scope = accountId ? `${meetingId}:${accountId}` : undefined;
  const choose = useRef(onChoose);
  choose.current = onChoose;
  const waiting =
    !!scope &&
    !deferred &&
    data?.accountConfirmation === 'confirmed' &&
    !!data.acceptance?.accountConfirmationRequired &&
    data.lastChoice !== 'off' &&
    !data.pausing &&
    data.choice === null;
  const acceptance = waiting ? data?.acceptance : undefined;
  const revision = acceptance?.revision;
  const name = acceptance?.acceptorName;

  useEffect(() => {
    if (!scope || revision === undefined || name === undefined) return;
    if (prompted.has(scope) || rememberedPrompt(meetingId)) return;
    prompted.add(scope);
    rememberPrompt(meetingId);
    rememberRoomMiraNotice(meetingId, revision);
    toast.message(t('indicator_on', { name }), {
      description: `${t('choice_prompt')} ${t('room_notice')}`,
      duration: 15_000,
      action: {
        label: t('choice_prompt_action'),
        onClick: () => choose.current(),
      },
    });
  }, [meetingId, name, revision, scope, t]);

  // Whether this prompt is about to show, so the room notice waits for it
  // instead of showing a second one.
  return (
    waiting && !!scope && !prompted.has(scope) && !rememberedPrompt(meetingId)
  );
}
