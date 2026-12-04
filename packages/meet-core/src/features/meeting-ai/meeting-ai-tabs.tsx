'use client';

import { NotebookPen, Sparkles } from '@tuturuuu/icons';
import type { MeetAiSession, MeetAiState } from '@tuturuuu/internal-api';
import { Empty } from '@tuturuuu/ui/empty';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { MeetingLiveNotes } from './meeting-live-notes';
import { MeetingSessionNotes } from './meeting-session-notes';
import { MeetingTranscript } from './meeting-transcript';

/**
 * The panel's two views: the live transcript, and the notes, which hold the
 * running session's live notes above the summaries and action items written
 * when sessions stop. Each view has its own empty state.
 */
export function MeetingAiTabs({
  data,
  wsId,
  meetingId,
  inCall,
  live,
  perSpeaker,
  canManage,
  notesLanguage,
}: {
  data: MeetAiState;
  wsId: string;
  meetingId: string;
  inCall: boolean;
  live: boolean;
  perSpeaker: boolean;
  canManage: boolean;
  notesLanguage?: 'en' | 'vi';
}) {
  const t = useTranslations('meet.ai');
  const active = data.sessions.find(
    (session: MeetAiSession) => !session.ended_at
  );
  const liveNotes = !!active && inCall;
  const summarized = data.sessions.some(
    (session: MeetAiSession) => session.notes
  );
  return (
    <Tabs
      defaultValue={inCall ? 'transcript' : 'notes'}
      className="flex min-h-0 flex-1 flex-col"
    >
      <TabsList className="w-full">
        <TabsTrigger value="transcript" className="flex-1">
          {t('transcript_tab')}
        </TabsTrigger>
        <TabsTrigger value="notes" className="flex-1">
          {t('notes')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="transcript" className="min-h-0">
        <MeetingTranscript
          chunks={data.chunks}
          heading={false}
          live={live}
          className="max-h-[min(32rem,60dvh)]"
        />
      </TabsContent>
      <TabsContent value="notes" className="space-y-4">
        {perSpeaker ? (
          <p className="text-muted-foreground text-sm">
            {t('self_notes_pickup')}
          </p>
        ) : null}
        {liveNotes && active ? (
          <MeetingLiveNotes
            wsId={wsId}
            meetingId={meetingId}
            sessionId={active.id}
            chunks={data.chunks}
            canManage={canManage}
            notesLanguage={notesLanguage}
          />
        ) : null}
        {summarized ? (
          <MeetingSessionNotes
            sessions={data.sessions}
            wsId={wsId}
            meetingId={meetingId}
          />
        ) : liveNotes ? null : (
          <Empty
            compact
            icon={active ? NotebookPen : Sparkles}
            title={t(active ? 'notes_idle_title' : 'summary_empty_title')}
            description={t(active ? 'notes_idle' : 'notes_empty')}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
