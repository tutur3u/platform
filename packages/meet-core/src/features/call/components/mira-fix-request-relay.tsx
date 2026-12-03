'use client';

import { requestRoomMiraFix } from '@tuturuuu/internal-api';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import {
  type MiraFixBlocker,
  useMiraFixRequestRelay,
} from '../lib/mira-fix-request';

/**
 * Posts a Request fix as one room chat line, so the workspace owners,
 * admins and staff in the call see who asked and what to fix; their own
 * Mira surfaces show Fix. The workspace owner is also notified outside the
 * meeting, once per meeting.
 */
export function MiraFixRequestRelay({
  meetingId,
  sendChat,
}: {
  meetingId: string;
  sendChat: (body: string) => Promise<unknown>;
}) {
  const t = useTranslations('meet.ai_refusal');
  const send = useCallback(
    (blocker: MiraFixBlocker) => {
      void sendChat(t(`fix_request_line.${blocker}`)).catch(() => undefined);
      void requestRoomMiraFix(meetingId, blocker).catch(() => undefined);
    },
    [meetingId, sendChat, t]
  );
  useMiraFixRequestRelay(send);
  return null;
}
