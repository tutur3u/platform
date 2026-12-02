import { useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { AiCosts } from '../../src/features/call/components/ai-costs';
import { CloudflareCosts } from '../../src/features/call/components/cloudflare-costs';
import { ConnectionPanel } from '../../src/features/call/components/connection-panel';
import { DeviceSettings } from '../../src/features/call/components/device-settings';
import { EventModeSetting } from '../../src/features/call/components/event-mode-setting';
import { MeetSettingsStack } from '../../src/features/call/components/meet-settings-card';
import { RoomPermissionToggles } from '../../src/features/call/components/participants-panel';
import { PersonalChatPrivacyRow } from '../../src/features/call/components/personal-chat-toolbar';
import { RoomMediaHealth } from '../../src/features/call/components/room-media-health';
import { ActivityPlacementSetting } from '../../src/features/call/components/activity-placement-setting';
import { BandwidthSetting } from '../../src/features/call/components/bandwidth-setting';
import { CallActivitySettings } from '../../src/features/call/components/call-activity-settings';
import { ThumbnailModeSetting } from '../../src/features/call/components/thumbnail-mode-setting';
import type { BandwidthMode } from '../../src/features/call/lib/bandwidth';
import { useLargeRoomLabels } from '../../src/features/call/lib/large-room-labels';
import { createMediaPolicy } from '../../src/features/call/lib/media-policy';
import { useActivityPlacementPreference } from '../../src/features/call/stage-layout/use-activity-placement-preference';

// Renders the Meet settings pages and the Private Assistant notice with a
// local stand-in for the room controller, so screenshots need no live call.
const MEETING = 'fixture-settings';

const peer = (roundTripMs: number | null, packets: number) => ({
  state: 'connected',
  roundTripMs,
  statsUnavailable: false,
  tracks: [],
  streams: [
    { direction: 'sent', kind: 'audio', packets, bytes: 0, framesDecoded: 0 },
    {
      direction: 'sent',
      kind: 'video',
      packets: packets * 3,
      bytes: 0,
      framesDecoded: 0,
    },
  ],
});

const room = {
  media: { audioEnabled: true },
  getSelectedDevices: () => ({ audio: '', video: '' }),
  selectDevice: async () => {},
  reconnectMedia: () => {},
  getAudioProcessing: () => ({
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  }),
  getAudioProcessingSettings: () => ({
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  }),
  setAudioProcessing: async () => {},
  updateSettings: () => {},
  getMediaDiagnostics: async () => ({}),
} as never;

const mediaPolicy = createMediaPolicy(null);
let bandwidthMode: BandwidthMode = 'auto';
const bandwidthRoom = {
  getBandwidthMode: () => bandwidthMode,
  setBandwidthMode: (mode: BandwidthMode) => {
    bandwidthMode = mode;
  },
};

const health = {
  reporters: 6,
  cameraReporters: 4,
  freezeReporters: 1,
  sendKbps: { p50: 420, p95: 880 },
  recvVideoKbps: { p50: 610, p95: 1240 },
  recvLoss: { p50: 0.002, p95: 0.011 },
  rttMs: { p50: 48, p95: 96 },
  freezesPerMinute: 0.12,
  layers: { high: 3, mid: 2, low: 1 },
  overEntitlement: 0,
  cpuLimited: 0,
  audioOnly: 1,
  hidden: 0,
  smallMode: 2,
};

const costs = {
  budget: {
    expiresAt: Date.UTC(2026, 10, 29, 18, 30),
    participantMilliseconds: 41 * 60000,
    maxPublishers: 50,
    maxViewers: 100,
  },
  cloudflare: {
    receivedBytes: 182_000_000,
    devices: 6,
    reportingDevices: 6,
    webSocketMessages: 3400,
    httpRequests: 120,
    storageWrites: 412,
    sfuEgressUsd: 0.0091,
    durableRequestsUsd: 0.00042,
    pricingDate: '2026-11-01',
  },
  live: { sessions: 2, costUsd: 0.031, incomplete: 0 },
  miraRequests: 14,
  miraCostUsd: 0.0124,
  miraUnpriced: 0,
};

function useLiveTelemetry() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(
      () => setTick((value) => (value < 24 ? value + 1 : value)),
      120
    );
    return () => window.clearInterval(id);
  }, []);
  return useMemo(() => {
    const latency = Math.round(42 + 18 * Math.sin(tick / 2) + (tick % 5) * 4);
    return {
      signaling: 'open',
      attachedParticipants: 5,
      publisher: peer(latency, 1200 + tick * 40),
      subscriber: { ...peer(null, 5400 + tick * 90), roundTripMs: null },
    } as never;
  }, [tick]);
}

function Page({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-6 py-8">
      <h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
      {children}
    </div>
  );
}

export function SettingsScene({ page }: { page: string }) {
  const t = useTranslations('meet.call');
  const liveT = useTranslations('meet.live');
  const telemetry = useLiveTelemetry();
  const queryClient = useQueryClient();
  queryClient.setQueryData(['meet-room-costs', MEETING], costs);
  queryClient.setQueryData(['meet-room-media-health', MEETING], health);
  const [sound, setSound] = useState(true);
  const labels = useLargeRoomLabels();
  const placement = useActivityPlacementPreference('fixture', MEETING);
  if (page === 'chat')
    return (
      <div className="flex h-screen justify-end bg-background">
        <aside className="flex w-[420px] flex-col border-s">
          <div className="border-b px-4 py-3 font-medium text-sm">Chat</div>
          <PersonalChatPrivacyRow
            summary={liveT('private_notice_summary')}
            permissions={{ fixedRules: true }}
          />
        </aside>
      </div>
    );
  if (page === 'permissions')
    return (
      <Page title={t('settings_title')}>
        <SettingsSection>
          <RoomPermissionToggles settings={{} as never} isHost />
          <EventModeSetting room={room} />
        </SettingsSection>
      </Page>
    );
  if (page === 'media')
    return (
      <Page title={labels('settings_media')}>
        <SettingsSection title={labels('settings_large_room')}>
          <BandwidthSetting room={bandwidthRoom} />
          <ThumbnailModeSetting policy={mediaPolicy} />
        </SettingsSection>
      </Page>
    );
  if (page === 'activities')
    return (
      <Page title={t('activities.settings')}>
        <MeetSettingsStack>
          <ActivityPlacementSetting control={placement} variant="card" />
          <CallActivitySettings
            mode="hosts"
            onMode={() => {}}
            navigationAutoAccept
            onNavigationAutoAccept={() => {}}
            defaultActivity="tool:polls"
            onDefaultActivity={() => {}}
          />
        </MeetSettingsStack>
      </Page>
    );
  if (page === 'devices')
    return (
      <Page title={t('devices')}>
        <DeviceSettings
          room={room}
          outputDeviceId=""
          onOutput={() => {}}
          sound={sound}
          onSound={() => setSound((value) => !value)}
        />
      </Page>
    );
  return (
    <Page title={t('connection_title')}>
      <MeetSettingsStack className="gap-6">
        <ConnectionPanel
          embedded
          telemetry={telemetry}
          read={async () => telemetry}
          reconnect={() => {}}
        />
        <RoomMediaHealth
          meetingId={MEETING}
          read={async () => health as never}
        />
        <CloudflareCosts meetingId={MEETING} />
        <AiCosts
          data={
            {
              canManage: true,
              transcriptionCostUsd: 0.0042,
              notesCostUsd: 0.0011,
              inputTokens: 18200,
              outputTokens: 2400,
              model: 'google/gemini-3-flash',
              unpricedRequests: 0,
            } as never
          }
        />
      </MeetSettingsStack>
    </Page>
  );
}
