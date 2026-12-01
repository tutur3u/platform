'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import {
  type MiraFixBlocker,
  useMiraFixRequestRelay,
} from '../lib/mira-fix-request';

/**
 * Posts a Request fix as one room chat line, so the workspace owners,
 * admins and staff in the call see who asked and what to fix; their own
 * Mira surfaces show Fix.
 */
export function MiraFixRequestRelay({
  sendChat,
}: {
  sendChat: (body: string) => Promise<unknown>;
}) {
  const t = useTranslations('meet.ai_refusal');
  const send = useCallback(
    (blocker: MiraFixBlocker) => {
      void sendChat(t(`fix_request_line.${blocker}`)).catch(() => undefined);
    },
    [sendChat, t]
  );
  useMiraFixRequestRelay(send);
  return null;
}
