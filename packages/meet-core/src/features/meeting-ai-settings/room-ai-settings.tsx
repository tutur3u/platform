'use client';

import { createContext, type ReactNode, useContext } from 'react';
import { useMiraAudience } from '../live-assistant/use-mira-audience';
import { MeetingAiUsageSection } from '../meeting-ai-usage/meeting-ai-usage-section';
import { MeetingAiSettingsPanel } from './meeting-ai-settings-panel';

const Available = createContext(false);

/**
 * Set by the app adapter when its API serves meeting AI settings. Apps that
 * leave it unset never show the panel or request the settings.
 */
export function MeetingAiSettingsAvailability({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  return <Available.Provider value={enabled}>{children}</Available.Provider>;
}

/**
 * Meeting AI settings and AI credit usage for the people the server lets
 * see them: room hosts and admins and the hosting workspace owner. The owner check
 * reuses the Mira audience read the same settings tab already makes; the
 * server still decides every read and save.
 */
export function RoomAiSettings({
  meetingId,
  wsId,
  isHost,
}: {
  meetingId: string;
  wsId?: string;
  isHost: boolean;
}) {
  const available = useContext(Available);
  const audience = useMiraAudience(available && !isHost ? wsId : undefined);
  const canManage = available && (isHost || audience.owner);
  if (!canManage) return null;
  return (
    <>
      <MeetingAiSettingsPanel meetingId={meetingId} wsId={wsId} canManage />
      <MeetingAiUsageSection meetingId={meetingId} />
    </>
  );
}
