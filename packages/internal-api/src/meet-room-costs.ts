import { encodePathSegment, getInternalApiClient } from './client';

export interface MeetSameRoomAudioTelemetrySummary {
  groupCreates: number;
  groupJoins: number;
  groupLeaves: number;
  peakGroupSize: number;
  peakActiveGroups: number;
  avgGroupSizeOnJoin: number;
  activeGroupCount: number;
  activeGroupedMembers: number;
  primaryFailovers: number;
  manualPrimaryClaims: number;
  overlapDetectionsGrouped: number;
  overlapDetectionsUngrouped: number;
  mutePolicyConflicts: number;
  clientErrorTotal: number;
  clientErrors: Record<string, number | undefined>;
  clientReportsAccepted: number;
  regressionSignals: number;
  firstEventAt: string | null;
  lastEventAt: string | null;
}

export function getMeetRoomCosts(meetingId: string) {
  return getInternalApiClient().json<{
    budget?: {
      historicalUsageUnknown?: boolean;
      expiresAt: number;
      participantMilliseconds: number;
      maxPublishers: number;
      maxViewers: number;
    };
    cloudflare: null | {
      receivedBytes: number;
      devices: number;
      reportingDevices: number;
      limitedReports?: number;
      webSocketMessages: number;
      httpRequests: number;
      storageWrites: number;
      sfuEgressUsd: number;
      durableRequestsUsd: number;
      pricingDate: string;
    };
    live?: { sessions: number; costUsd: number; incomplete: number };
    miraRequests: number;
    miraCostUsd: number;
    miraUnpriced: number;
    sameRoomAudio?: MeetSameRoomAudioTelemetrySummary | null;
  }>(`/api/meet-call/${encodePathSegment(meetingId)}/costs`, {
    cache: 'no-store',
  });
}

export function getMeetSameRoomAudioTelemetry(meetingId: string) {
  return getInternalApiClient().json<{
    sameRoomAudio: MeetSameRoomAudioTelemetrySummary | null;
  }>(
    `/api/meet-call/${encodePathSegment(meetingId)}/costs?scope=same-room-telemetry`,
    {
      cache: 'no-store',
    }
  );
}
