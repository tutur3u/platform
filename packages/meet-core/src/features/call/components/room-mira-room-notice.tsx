'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

/**
 * The room Mira notice. When someone asks room Mira, the room chat context it
 * sends to Google Gemini can include other participants' messages; those
 * participants are informed by this notice, and only the person asking needs
 * their own Mira AI data consent.
 */
export function RoomMiraRoomNotice() {
  const t = useTranslations('meet.mira_consent');
  return (
    <p className="text-pretty text-muted-foreground text-xs">
      {t('room_notice')}
    </p>
  );
}

const shown = new Map<string, number>();
const storageKey = (meetingId: string) => 'mira-room-notice:' + meetingId;

/** Whether this tab already showed the notice for this acceptance. */
export function roomMiraNoticeShown(meetingId: string, revision: number) {
  if (shown.get(meetingId) === revision) return true;
  try {
    return sessionStorage.getItem(storageKey(meetingId)) === String(revision);
  } catch {
    return false;
  }
}

/** Records that the notice was shown; keeps only the meeting and revision. */
export function rememberRoomMiraNotice(meetingId: string, revision: number) {
  shown.set(meetingId, revision);
  try {
    sessionStorage.setItem(storageKey(meetingId), String(revision));
  } catch {
    // The in-memory record still covers this tab.
  }
}

/**
 * Shows every admitted participant, guests included, a non-blocking notice
 * once per acceptance in a browser session: who turned Mira on and that
 * Google Gemini may read the room chat when someone asks. `waiting` holds it
 * while another Mira surface (the confirmation dialog or the auto-on notice,
 * which carries the same line) has the participant's attention.
 */
export function useRoomMiraFirstJoinNotice({
  meetingId,
  acceptance,
  waiting,
  onAbout,
}: {
  meetingId: string;
  acceptance: { revision: number; acceptorName: string } | null | undefined;
  waiting: boolean;
  onAbout: () => void;
}) {
  const t = useTranslations('meet.mira_consent');
  const about = useRef(onAbout);
  about.current = onAbout;
  const revision = acceptance?.revision;
  const name = acceptance?.acceptorName;

  useEffect(() => {
    if (revision === undefined || name === undefined || waiting) return;
    if (roomMiraNoticeShown(meetingId, revision)) return;
    rememberRoomMiraNotice(meetingId, revision);
    toast.message(t('indicator_on', { name }), {
      description: t('room_notice'),
      duration: 15_000,
      action: { label: t('about'), onClick: () => about.current() },
    });
  }, [meetingId, name, revision, t, waiting]);
}
