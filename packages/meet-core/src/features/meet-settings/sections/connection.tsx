'use client';

import { useQuery } from '@tanstack/react-query';
import { getMeetAiState } from '@tuturuuu/internal-api';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { AiCosts } from '../../call/components/ai-costs';
import { CloudflareCosts } from '../../call/components/cloudflare-costs';
import { ConnectionPanel } from '../../call/components/connection-panel';
import { RoomMediaHealth } from '../../call/components/room-media-health';
import { PlaybackTrialPanel } from '../../call/same-room-audio/playback-trial-panel';
import type { MeetSettingsSurface } from '../surface';

/** What the meeting cost, for its host. */
function MeetingCosts({ meeting, call, workspace }: MeetSettingsSurface) {
  const wsId = workspace?.id ?? '';
  const meetingId = meeting?.id ?? '';
  const ended = useQuery({
    queryKey: ['meet-ai', wsId, meetingId],
    queryFn: () => getMeetAiState(wsId, meetingId),
    enabled: !call && !!wsId && !!meetingId,
    retry: false,
  });
  const ai = call ? call.ai.data : ended.data;
  return (
    <>
      <CloudflareCosts meetingId={meetingId} />
      {ai?.canManage && <AiCosts data={ai} />}
    </>
  );
}

export function ConnectionPage(surface: MeetSettingsSurface) {
  const t = useTranslations('meet.settings');
  const { call, meeting } = surface;
  const room = call?.room;
  const manages = room?.state.canManageParticipants ?? meeting?.host === true;
  return (
    <>
      {room ? (
        <ConnectionPanel
          embedded
          telemetry={call.telemetry}
          read={room.getMediaDiagnostics}
          reconnect={room.reconnectMedia}
        />
      ) : (
        <SettingsSection>
          <SettingsSectionMessage>
            {t('connection_no_call')}
          </SettingsSectionMessage>
        </SettingsSection>
      )}
      {call?.playbackTrial && <PlaybackTrialPanel trial={call.playbackTrial} />}
      {room && manages && meeting && (
        <RoomMediaHealth meetingId={meeting.id} read={room.readMediaQuality} />
      )}
      {meeting?.host ? (
        <MeetingCosts {...surface} />
      ) : (
        <SettingsSection title={t('sections.costs')}>
          <SettingsSectionMessage>
            {t(meeting ? 'host_only_report' : 'costs_no_meeting')}
          </SettingsSectionMessage>
        </SettingsSection>
      )}
    </>
  );
}
