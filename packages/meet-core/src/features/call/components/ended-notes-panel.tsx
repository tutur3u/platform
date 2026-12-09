'use client';
import { showMeetingAiFailure } from '@tuturuuu/meet-core/features/meeting-ai/failure-toast';
import { useMeetingAi } from '@tuturuuu/meet-core/features/meeting-ai/use-meeting-ai';
import { MissingNotesAction } from '../../meeting-ai/missing-notes-action';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  type EndedNotesAvailability,
  endedNotesAvailability,
} from '../lib/ended-meeting-facts';
import { MeetingSessionNotes } from '../../meeting-ai/meeting-session-notes';
import {
  MeetingTranscript,
  TranscriptCoverageNotice,
  transcriptNoisePreferenceKey,
} from '../../meeting-ai/meeting-transcript';

export type EndedReader = Exclude<EndedNotesAvailability, 'loading' | 'none'>;

export function isEndedReader(
  value: EndedNotesAvailability
): value is EndedReader {
  return value === 'notes' || value === 'transcript' || value === 'both';
}

/**
 * The ended page's single read of the meet-ai state. It shares the notes
 * reader's query cache, so the button label and the reader never disagree.
 */
export function useEndedNotes(
  wsId: string,
  meetingId: string,
  canSeeNotes: boolean
) {
  const ai = useMeetingAi(wsId, meetingId, [], false, canSeeNotes);
  const availability: EndedNotesAvailability = canSeeNotes
    ? endedNotesAvailability({ data: ai.data, error: ai.error })
    : 'none';
  return { ai, availability };
}

const HEADINGS = {
  notes: 'ended_reader_notes',
  transcript: 'ended_reader_transcript',
  both: 'ended_reader_both',
} as const satisfies Record<EndedReader, string>;

/**
 * Notes and transcript for a closed room. Tabs appear only when both exist;
 * one kind of content renders directly.
 */
export function EndedNotesPanel({
  ai,
  accountId,
  reader,
}: {
  ai: ReturnType<typeof useMeetingAi>;
  accountId: string;
  reader: EndedReader;
}) {
  const t = useTranslations('meet.call');
  const aiT = useTranslations('meet.ai');
  const headingId = useId();
  const data = ai.data;
  if (!data) return null;
  const canRetry =
    data.canManage && data.configured && data.available !== false;
  const notes = (
    <div className="grid gap-5">
      <TranscriptCoverageNotice sessions={data.sessions} chunks={data.chunks} />
      <MeetingSessionNotes
        sessions={data.sessions}
        wsId={ai.wsId}
        meetingId={ai.meetingId}
        variant="ended"
      />
    </div>
  );
  const transcript = (
    <MeetingTranscript
      chunks={data.chunks}
      key={accountId}
      noisePreferenceKey={transcriptNoisePreferenceKey(accountId)}
      heading={false}
      showGaps
      className="max-h-[min(36rem,60dvh)]"
    />
  );
  const body = (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="flex-1 font-semibold text-lg">
          {t(HEADINGS[reader])}
        </h2>
        {canRetry && (
          <MissingNotesAction
            sessions={data.sessions}
            busy={ai.busy}
            finish={(sessionId) => ai.finish(sessionId)}
            onError={(error) => showMeetingAiFailure(aiT, error)}
            closedRoomHost={accountId}
            className="rounded-full"
          />
        )}
      </div>
      {reader === 'both' ? (
        <Tabs defaultValue="notes" className="min-h-0 gap-4">
          <TabsList className="w-full">
            <TabsTrigger value="notes" className="flex-1">
              {t('ended_reader_notes')}
            </TabsTrigger>
            <TabsTrigger value="transcript" className="flex-1">
              {t('ended_reader_transcript')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="notes">{notes}</TabsContent>
          <TabsContent value="transcript">{transcript}</TabsContent>
        </Tabs>
      ) : reader === 'notes' ? (
        notes
      ) : (
        transcript
      )}
    </>
  );
  return (
    <section
      aria-labelledby={headingId}
      className="grid gap-4 rounded-2xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6"
    >
      {body}
    </section>
  );
}
