import { MeetSettingsButton } from '../../src/features/meet-settings/settings-button';
import { MeetSettingsProvider } from '../../src/features/meet-settings/open-settings';
import {
  LazyMeetSettingsDialog,
  MeetSettingsMount,
} from '../../src/features/meet-settings/settings-mount';
import { createMediaPolicy } from '../../src/features/call/lib/media-policy';
import type { MeetRoomController } from '../../src/features/call/lib/room-controller';
import { PrejoinStage } from '../../src/features/call/prejoin/prejoin-stage';
import { usePrejoinCapture } from '../../src/features/call/prejoin/use-prejoin-capture';
import { useActivityPlacementPreference } from '../../src/features/call/stage-layout/use-activity-placement-preference';
import { SidebarProvider } from '@tuturuuu/satellite/sidebar-context';
import { SatelliteSettingsDialogHost } from '@tuturuuu/satellite/user-nav-client';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';

export const SETTINGS_SCENE_ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a1';
const WORKSPACE_ID = '00000000-0000-4000-8000-0000000000b1';
const MEETING_ID = '00000000-0000-4000-8000-0000000000c1';

export type SettingsSceneRole = 'host' | 'participant';

const user = {
  display_name: 'Fixture Person',
  email: 'fixture@example.com',
  id: SETTINGS_SCENE_ACCOUNT_ID,
} as WorkspaceUser;
const account = { id: SETTINGS_SCENE_ACCOUNT_ID, user };
const audio = {
  autoGainControl: true,
  echoCancellation: true,
  noiseSuppression: true,
};

/** A connected room that keeps the settings it is told, as the server does. */
function useSettingsRoom(role: SettingsSceneRole) {
  const host = role === 'host';
  const [settings, setSettings] = useState<MeetRoomSettings>({
    advancedTools: 'hosts',
    navigationAutoAccept: true,
    saveChat: true,
    shareNotes: false,
    transport: 'media',
  });
  const [mediaPolicy] = useState(() => createMediaPolicy(null));
  return useMemo(
    () =>
      ({
        clearChat: async () => {},
        getAudioProcessing: () => audio,
        getAudioProcessingSettings: () => audio,
        getBandwidthMode: () => 'auto',
        getMediaDiagnostics: async () => ({}),
        getSelectedDevices: () => ({ audio: '', video: '' }),
        media: { audioEnabled: true, videoEnabled: true },
        mediaPolicy,
        readMediaQuality: async () => ({}),
        reconnectMedia: () => {},
        selectDevice: async () => {},
        setAudioProcessing: async () => {},
        setBandwidthMode: () => {},
        updateSettings: async (patch: Partial<MeetRoomSettings>) => {
          setSettings((current) => ({ ...current, ...patch }));
          return null;
        },
        state: {
          canManageParticipants: host,
          classRole: role,
          classViewersAvailable: true,
          eventHost: host,
          maxParticipants: 100,
          participants: {
            me: { displayName: 'Fixture Person', userId: 'me' },
          },
          role: host ? 'host' : 'speaker',
          selfUserId: 'me',
          settings,
          settingsFeatures: [
            'assistantLanguage',
            'chatHistory',
            'joinQr',
            'joinQrPin',
            'miraProactiveOptions',
          ],
        },
      }) as unknown as MeetRoomController,
    [host, mediaPolicy, role, settings]
  );
}

function CallScene({ role }: { role: SettingsSceneRole }) {
  const room = useSettingsRoom(role);
  const host = role === 'host';
  const placement = useActivityPlacementPreference(
    SETTINGS_SCENE_ACCOUNT_ID,
    MEETING_ID
  );
  return (
    <main className="min-h-dvh bg-background p-4 text-foreground">
      <MeetSettingsButton variant="icon" />
      <MeetSettingsMount
        place="call"
        call={{ ai: { data: { canManage: host } } as never, placement, room }}
        devices={{ audio: '', output: '', select: () => {}, video: '' }}
        meeting={{ host, id: MEETING_ID }}
      />
    </main>
  );
}

function WaitingScene() {
  const t = useTranslations('meet.call');
  const capture = usePrejoinCapture({
    audioDeviceId: '',
    audioEnabled: false,
    outputDeviceId: '',
    videoDeviceId: '',
    videoEnabled: false,
  });
  return (
    <PrejoinStage
      back={{ label: t('prejoin.back'), onClick: () => {} }}
      capture={capture}
      name="Fixture Person"
      onSubmit={() => {}}
      phase={{ kind: 'ready', label: t('join_now') }}
      title="Weekly planning"
    />
  );
}

/** A workspace page, or with `meeting` a meeting's details page. */
function WorkspaceScene({
  role,
  meeting,
}: {
  role: SettingsSceneRole;
  meeting: boolean;
}) {
  const host = role === 'host';
  return (
    <SidebarProvider initialBehavior="expanded">
      <main className="min-h-dvh bg-background p-8 text-foreground">
        <MeetSettingsButton variant={meeting ? 'action' : 'icon'} />
      </main>
      <SatelliteSettingsDialogHost
        centralUrl="http://127.0.0.1:5213"
        settingsDialog={
          <LazyMeetSettingsDialog
            surface={{
              account,
              canManageVersionBadge: false,
              meeting: meeting ? { host, id: MEETING_ID } : undefined,
              place: meeting ? 'meeting' : 'workspace',
              workspace: {
                canManage: host,
                id: WORKSPACE_ID,
                member: true,
                name: 'Northwind',
              },
            }}
          />
        }
        user={user}
      />
    </SidebarProvider>
  );
}

/**
 * Meet settings from each place they open, mounted by `settings.html` through
 * the same hosts as the app. The browser check serves every `/api` route.
 */
export function SettingsDialogScene({
  scene,
  role,
}: {
  scene: string | null;
  role: SettingsSceneRole;
}) {
  if (scene !== 'call' && scene !== 'waiting')
    return <WorkspaceScene role={role} meeting={scene === 'meeting'} />;
  return (
    <MeetSettingsProvider
      account={account}
      meeting={{ host: role === 'host', id: MEETING_ID }}
      workspace={{ canManage: role === 'host', id: WORKSPACE_ID, member: true }}
    >
      {scene === 'call' ? <CallScene role={role} /> : <WaitingScene />}
    </MeetSettingsProvider>
  );
}
