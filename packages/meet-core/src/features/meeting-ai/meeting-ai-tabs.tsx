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
 * The panel's three views: the live transcript, the running session's live
 * notes, and the summaries written when sessions stop. Each view has its own
 * empty state.
 */
export function MeetingAiTabs({
  data,
  wsId,
  meetingId,
  inCall,
  live,
  perSpeaker,
  canManage,
}: {
  data: MeetAiState;
  wsId: string;
  meetingId: string;
  inCall: boolean;
  live: boolean;
  perSpeaker: boolean;
  canManage: boolean;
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
    <Tabs defaultValue={inCall ? 'transcript' : 'summary'} className="min-h-0">
      <TabsList className="w-full">
        <TabsTrigger value="transcript" className="flex-1">
          {t('transcript')}
        </TabsTrigger>
        <TabsTrigger value="notes" className="flex-1">
          {t('notes')}
        </TabsTrigger>
        <TabsTrigger value="summary" className="flex-1">
          {t('summary')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="transcript">
        <MeetingTranscript
          chunks={data.chunks}
          heading={false}
          live={live}
          className="max-h-[min(28rem,55dvh)]"
        />
      </TabsContent>
      <TabsContent value="notes" className="space-y-3">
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
          />
        ) : (
          <Empty
            compact
            icon={NotebookPen}
            title={t('notes_idle_title')}
            description={t('notes_idle')}
          />
        )}
      </TabsContent>
      <TabsContent value="summary" className="space-y-3">
        {summarized ? (
          <MeetingSessionNotes
            sessions={data.sessions}
            wsId={wsId}
            meetingId={meetingId}
          />
        ) : (
          <Empty
            compact
            icon={Sparkles}
            title={t('summary_empty_title')}
            description={t('notes_empty')}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
