'use client';
import { Clock, FileText, Users } from '@tuturuuu/icons';
import { useMeetingAi } from '@tuturuuu/meet-core/features/meeting-ai/use-meeting-ai';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { endedMeetingFacts } from '../lib/ended-meeting-facts';
import { confirmedEndedData } from '../lib/ended-query-keys';
import { useViewRecordings } from '../lib/view-recordings';

type Tone = 'neutral' | 'done' | 'pending';

/**
 * Duration, speakers and transcript state for an ended meeting; the
 * recordings themselves are listed with the meeting's activities. Only note
 * readers query anything: the meet-ai state shares the notes reader's cache.
 * The recording fact needs the room's recording grant as well, and a refused
 * recordings read stays an unknown fact.
 */
export function EndedMeetingFactsRow({
  accountId,
  wsId,
  meetingId,
  canSeeNotes,
  canReadRecordings,
}: {
  accountId: string;
  wsId: string;
  meetingId: string;
  canSeeNotes: boolean;
  canReadRecordings: boolean;
}) {
  const t = useTranslations('meet.call');
  const ai = useMeetingAi(wsId, meetingId, [], false, canSeeNotes);
  const records = useViewRecordings(meetingId, {
    accountId,
    enabled: canSeeNotes && canReadRecordings,
  });
  if (!canSeeNotes) return null;
  const facts = endedMeetingFacts({
    ai: ai.data,
    // Only a successful read made for this view counts.
    recordings: canReadRecordings
      ? (confirmedEndedData(records)?.recordings ?? null)
      : null,
  });
  const chips: Array<{
    key: string;
    tone: Tone;
    icon: ReactNode;
    label: string;
    /** Jumps to the reader that holds this fact. */
    href?: string;
  }> = [];
  if (facts.minutes !== null)
    chips.push({
      key: 'minutes',
      tone: 'neutral',
      icon: <Clock className="size-4" />,
      label: t('ended_minutes', { minutes: facts.minutes }),
    });
  if (facts.speakers !== null)
    chips.push({
      key: 'speakers',
      tone: 'neutral',
      icon: <Users className="size-4" />,
      label: t('ended_speakers', { count: facts.speakers }),
    });
  if (facts.transcript === 'ready' || facts.transcript === 'processing')
    chips.push({
      key: 'transcript',
      tone: facts.transcript === 'ready' ? 'done' : 'pending',
      icon: <FileText className="size-4" />,
      href: facts.transcript === 'ready' ? '#meet-recap-notes' : undefined,
      label: t(
        facts.transcript === 'ready'
          ? 'ended_transcript_ready'
          : 'ended_transcript_processing'
      ),
    });
  if (!chips.length) return null;
  return (
    <ul className="contents" data-testid="ended-meeting-facts">
      {chips.map((chip) => {
        const body = (
          <>
            {chip.icon}
            {chip.label}
          </>
        );
        return (
          <li
            key={chip.key}
            className={cn(
              'inline-flex items-center gap-1.5',
              chip.tone !== 'neutral' &&
                'rounded-full border px-2.5 py-0.5 text-xs',
              chip.tone === 'done' &&
                'border-success/30 bg-success/10 text-success',
              chip.tone === 'pending' &&
                'border-warning/30 bg-warning/10 text-warning'
            )}
          >
            {chip.href ? (
              <a
                href={chip.href}
                className="inline-flex items-center gap-1.5 underline-offset-4 hover:underline focus-visible:underline"
              >
                {body}
              </a>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}
