'use client';

import type { MeetAiState } from '@tuturuuu/internal-api';
import { endedNotesAvailability } from '@tuturuuu/meet-core/features/call/lib/ended-meeting-facts';
import { TranscriptCoverageNotice } from '@tuturuuu/meet-core/features/meeting-ai/meeting-transcript';
import { LoadingRegion, SkeletonText } from '@tuturuuu/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { type ReactNode, useMemo, useState } from 'react';
import { MeetingNotesTab } from './meeting-notes-tab';
import {
  MeetingTranscriptTab,
  type TranscriptFocus,
} from './meeting-transcript-tab';
import { toTranscriptLines } from './transcript-lines';

type Tab = 'notes' | 'transcript';

/** Renders only data the server already authorized for this viewer. */
export function MeetingNotesView({
  accountId,
  wsId,
  meetingId,
  title,
  data,
  isLoading,
  error,
  hostActions,
  visibility,
}: {
  accountId?: string;
  wsId: string;
  meetingId: string;
  title: string;
  data: MeetAiState | undefined;
  isLoading: boolean;
  error: unknown;
  hostActions?: ReactNode;
  visibility?: ReactNode;
}) {
  const t = useTranslations('meet.notes_page');
  const [tab, setTab] = useState<Tab>('notes');
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<TranscriptFocus>(null);
  const lines = useMemo(() => toTranscriptLines(data?.chunks ?? []), [data]);
  const jump = (lineId: string) => {
    setQuery('');
    setFocus((current) => ({ lineId, nonce: (current?.nonce ?? 0) + 1 }));
    setTab('transcript');
  };
  // The same rule the ended page uses, so the action and the tabs agree.
  const available = endedNotesAvailability({ data });
  const hasNotes = available === 'notes' || available === 'both';
  const hasTranscript = available === 'transcript' || available === 'both';
  const notesTab = data && (
    <div className="space-y-5">
      <TranscriptCoverageNotice sessions={data.sessions} chunks={data.chunks} />
      <MeetingNotesTab
        wsId={wsId}
        meetingId={meetingId}
        sessions={data.sessions}
        lines={lines}
        onJump={jump}
      />
    </div>
  );
  const transcriptTab = (
    <MeetingTranscriptTab
      key={accountId}
      accountId={accountId}
      title={title}
      lines={lines}
      query={query}
      onQueryChange={setQuery}
      focus={focus}
    />
  );

  return (
    <section
      aria-labelledby="meeting-notes-title"
      className="space-y-4 rounded-xl border bg-card p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="meeting-notes-title" className="font-semibold text-lg">
            {t('title')}
          </h2>
          <p className="text-muted-foreground text-xs">{t('ai_notice')}</p>
        </div>
        {hostActions}
      </div>
      {visibility}
      {isLoading ? (
        <LoadingRegion srLabel={t('loading')}>
          <SkeletonText lines={5} />
        </LoadingRegion>
      ) : error && !data ? (
        <p role="alert" className="text-destructive text-sm">
          {t('unavailable')}
        </p>
      ) : data && hasTranscript && !hasNotes ? (
        transcriptTab
      ) : data && !hasTranscript ? (
        // Tabs appear only when there are both notes and a transcript to switch between.
        notesTab
      ) : data ? (
        <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="notes" className="flex-1 sm:flex-none">
              {t('tab_notes')}
            </TabsTrigger>
            <TabsTrigger value="transcript" className="flex-1 sm:flex-none">
              {t('tab_transcript')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="notes" className="pt-4">
            {notesTab}
          </TabsContent>
          <TabsContent value="transcript" className="pt-4">
            {transcriptTab}
          </TabsContent>
        </Tabs>
      ) : null}
    </section>
  );
}
