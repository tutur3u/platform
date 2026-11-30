'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type MeetAiSettingsPatch,
  meetAiSettingsKey,
  readMeetAiSettings,
  updateMeetAiSettings,
} from './ai-settings-contract';

/** The meeting's AI settings, loaded only for people who can change them. */
export function useMeetAiSettings(meetingId: string, enabled: boolean) {
  return useQuery({
    queryKey: meetAiSettingsKey(meetingId),
    queryFn: () => readMeetAiSettings(meetingId),
    enabled,
    retry: false,
  });
}

/** Saves one change; the response replaces the cached settings. */
export function useUpdateMeetAiSettings(meetingId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: MeetAiSettingsPatch) =>
      updateMeetAiSettings(meetingId, patch),
    onSuccess: (settings) =>
      client.setQueryData(meetAiSettingsKey(meetingId), settings),
  });
}
