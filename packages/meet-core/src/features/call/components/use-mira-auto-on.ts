'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { rememberRoomMiraNotice } from './room-mira-room-notice';
import type { useRoomMira } from './use-room-mira';

const notices = new Map<string, string>();

function rememberedNotice(meetingId: string) {
  try {
    return sessionStorage.getItem(noticeKey(meetingId)) === '1';
  } catch {
    return false;
  }
}

function noticeKey(meetingId: string) {
  return 'mira-auto-on:' + meetingId;
}

function rememberNotice(meetingId: string) {
  try {
    sessionStorage.setItem(noticeKey(meetingId), '1');
  } catch {
    // The in-memory record still covers this tab.
  }
}

export function useMiraAutoOn({
  meetingId,
  accountId,
  mira,
  deferred,
}: {
  meetingId: string;
  accountId?: string;
  mira: ReturnType<typeof useRoomMira>;
  deferred: boolean;
}) {
  const t = useTranslations('meet.mira_consent');
  const { data, dataUpdatedAt, noticeKnown, choosing, turningOn } = mira;
  const { mutate: choose } = mira.choose;
  const scope = accountId
    ? `mira-auto-on:${meetingId}:${accountId}`
    : undefined;
  const off = useRef({ scope, choose });
  off.current = { scope, choose };
  const lastAttempt = useRef<{
    scope: string;
    revision: number;
    read: number;
    count: number;
  } | null>(null);

  useEffect(() => {
    const acceptance = data?.acceptance;
    if (
      !scope ||
      data?.accountConfirmation !== 'confirmed' ||
      !acceptance?.accountConfirmationRequired ||
      data.lastChoice === 'off' ||
      data.pausing ||
      data.autoJoinBlocked ||
      !noticeKnown ||
      deferred ||
      (data.choice !== null && data.choice !== 'on')
    )
      return;

    const text = t('indicator_on', { name: acceptance.acceptorName });
    const shown = notices.get(scope);
    if (shown === undefined && rememberedNotice(meetingId)) return;
    if (shown === undefined) {
      toast.message(text, {
        // Display only: the attested notice text stays the indicator line.
        description: t('room_notice'),
        duration: 15_000,
        action: {
          label: t('turn_off_for_me'),
          onClick: () => {
            if (off.current.scope === scope)
              off.current.choose({
                choice: 'off',
                source: 'toggle',
                noticeText: text,
              });
          },
        },
      });
      notices.set(scope, text);
      rememberNotice(meetingId);
      rememberRoomMiraNotice(meetingId, acceptance.revision);
    }
    // A later revision can use the notice already shown only if its text
    // still matches. A different acceptor or locale needs an explicit choice.
    if (
      (shown !== undefined && shown !== text) ||
      data.choice === 'on' ||
      choosing ||
      turningOn
    )
      return;

    const { revision } = acceptance;
    const last = lastAttempt.current;
    const previous =
      last && last.scope === scope && last.revision === revision ? last : null;
    if (previous && (previous.read === dataUpdatedAt || previous.count >= 5))
      return;
    lastAttempt.current = {
      scope,
      revision,
      read: dataUpdatedAt,
      count: (previous?.count ?? 0) + 1,
    };
    choose({ choice: 'on', source: 'auto_on', noticeText: text });
  }, [
    choose,
    choosing,
    data,
    dataUpdatedAt,
    deferred,
    meetingId,
    noticeKnown,
    scope,
    t,
    turningOn,
  ]);

  // Whether this hook is about to show its own notice, so the room notice
  // waits for it instead of showing a second one.
  return (
    !!scope &&
    !deferred &&
    data?.accountConfirmation === 'confirmed' &&
    !!data.acceptance?.accountConfirmationRequired &&
    data.lastChoice !== 'off' &&
    !data.pausing &&
    !data.autoJoinBlocked &&
    (data.choice === null || data.choice === 'on') &&
    !notices.has(scope) &&
    !rememberedNotice(meetingId)
  );
}
