'use client';
import { useQuery } from '@tanstack/react-query';
import { ArrowRightLeft, Laptop, Loader2, RefreshCw } from '@tuturuuu/icons';
import { createMeetCallRealtimeToken } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MeetSettingsProvider } from '../../meet-settings/open-settings';
import { MeetingAiSettingsAvailability } from '../../meeting-ai-settings/room-ai-settings';
import { useTabDeviceId } from '../hooks/use-tab-device-id';
import {
  retryStartup,
  startupErrorKey,
  startupRefreshable,
} from '../lib/startup-error';
import { NameSetupPrejoin } from '../prejoin/name-setup-prejoin';
import { PrejoinConnecting } from '../prejoin/prejoin-connecting';
import {
  PrejoinProvider,
  usePrejoin,
  usePrejoinInfo,
  usePrejoinJoinIntent,
} from '../prejoin/prejoin-context';
import { CallPreparation } from './call-preparation';
import type { ConnectedCallShell as ConnectedCallShellType } from './call-shell';

const loadCallShell = () =>
  import('./call-shell').then((module) => module.ConnectedCallShell);
/** Starts downloading the call shell before the room page asks for it. */
export function preloadCallShell() {
  void loadCallShell().catch(() => {});
}
const ConnectedCallShell = dynamic(loadCallShell, {
  loading: () => <CallPreparation />,
});
// The redesigned join flow keeps the pre-join layout up while the chunk loads.
const PrejoinCallShell = dynamic(loadCallShell, {
  loading: () => <PrejoinConnecting />,
});

type CallShellProps = Omit<
  ComponentProps<typeof ConnectedCallShellType>,
  'token' | 'realtimeUrl'
>;

/** Set while the account still needs a display name; the session waits for it. */
export type CallShellNameSetup = { initialName: string; siteKey?: string };

export function CallShell({
  canRename,
  meetUxV2 = false,
  nameSetup,
  eventRoom,
  ...props
}: CallShellProps & {
  /** The viewer hosts this meeting; the server still checks each rename. */
  canRename?: boolean;
  meetUxV2?: boolean;
  nameSetup?: CallShellNameSetup;
  /** An event room, where the event sets who gets in and how many. */
  eventRoom?: boolean;
}) {
  const guest = !!props.requiresAccount;
  const settings = useMemo(
    () => ({
      account: guest ? null : { id: props.accountId },
      workspace: { id: props.wsId, member: props.canReadWorkspace === true },
      meeting: { id: props.meetingId, host: !!canRename && !guest, eventRoom },
    }),
    [
      canRename,
      eventRoom,
      guest,
      props.accountId,
      props.canReadWorkspace,
      props.meetingId,
      props.wsId,
    ]
  );
  const gate = !meetUxV2 ? (
    <DeviceSessionGate {...props} />
  ) : (
    <PrejoinProvider
      // The title, preview and Join request belong to this one meeting.
      key={props.meetingId}
      info={{
        meetingId: props.meetingId,
        meetingName: props.meetingName,
        displayName: props.defaultDisplayName,
        avatarUrl: props.defaultAvatarUrl,
        leaveHref: props.leaveHref,
        guest: props.requiresAccount,
        canRename: canRename && !props.requiresAccount,
      }}
    >
      <DeviceSessionGate {...props} nameSetup={nameSetup} prejoin />
    </PrejoinProvider>
  );
  return (
    <MeetSettingsProvider {...settings} siteKey={props.formsTurnstileSiteKey}>
      <MeetingAiSettingsAvailability enabled={!!props.meetingAiSettings}>
        {gate}
      </MeetingAiSettingsAvailability>
    </MeetSettingsProvider>
  );
}

function DeviceSessionGate({
  nameSetup,
  prejoin = false,
  ...props
}: CallShellProps & { nameSetup?: CallShellNameSetup; prejoin?: boolean }) {
  const t = useTranslations('meet.call');
  const pathname = usePathname();
  // Kept across reloads of this tab, so a reload resumes the same device; the
  // session waits until this page's claim on the id is confirmed.
  const deviceId = useTabDeviceId(props.meetingId, props.accountId);
  const [mode, setMode] = useState<'switch' | 'additional' | undefined>();
  // Download media controls alongside the device check, not before first paint.
  useEffect(() => {
    void loadCallShell().catch(() => {});
  }, []);
  const session = useQuery({
    queryKey: ['meet-device-session', props.meetingId, deviceId, mode],
    queryFn: ({ signal }) =>
      createMeetCallRealtimeToken(
        props.meetingId,
        undefined,
        { deviceId: deviceId ?? '', joinMode: mode },
        AbortSignal.any([signal, AbortSignal.timeout(12_000)])
      ),
    retry: (failures, error) =>
      retryStartup(failures, error, mode === 'switch'),
    retryDelay: (attempt) => Math.min(500 * 2 ** attempt, 2000),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    gcTime: 0,
    enabled: !nameSetup && !!deviceId,
  });
  // A retry bypasses `enabled`, so it also waits for the confirmed id.
  const retry = () => {
    if (deviceId) void session.refetch();
  };
  const choice = session.data?.requiresDeviceChoice;
  const errorKey = session.error ? startupErrorKey(session.error) : null;
  // A Join pressed while the device session loaded does not survive a failed
  // startup or a device choice; joining after either takes a fresh press.
  const joinIntent = usePrejoinJoinIntent();
  const cancelJoin = joinIntent?.cancel;
  useEffect(() => {
    if (choice || errorKey) cancelJoin?.();
  }, [cancelJoin, choice, errorKey]);
  // Sign-in, access, removal and missing-room outcomes replace the stage, so
  // its camera and microphone stop; a connection failure keeps them. A
  // retry that succeeds brings the preview back.
  const capture = usePrejoin();
  const finishCapture = capture?.finish;
  const resumeCapture = capture?.reset;
  const terminal = !!errorKey && errorKey !== 'startup_unavailable';
  const stoppedForOutcome = useRef(false);
  useEffect(() => {
    if (terminal) {
      stoppedForOutcome.current = true;
      finishCapture?.();
    } else if (stoppedForOutcome.current) {
      stoppedForOutcome.current = false;
      resumeCapture?.();
    }
  }, [finishCapture, resumeCapture, terminal]);
  // A title saved on the stage is newer than the one this page loaded with.
  const { leaveHref, meetingName } = usePrejoinInfo() ?? props;
  if (nameSetup) return <NameSetupPrejoin {...nameSetup} />;
  // The call shell opens the realtime session. That session is what the room
  // puts on the roster and announces as a join, so a member stays on the
  // local stage until they confirm. An early Join, including one carried from
  // the Meetings page, still opens the session so the room can finish it.
  // Guests already confirmed on their own screen, and their admission flow
  // needs the session. Once this shell is open, a dropped socket reconnects
  // inside it. Media stays on the local preview until that confirmed join
  // hands the devices to the room.
  if (
    session.data?.token &&
    !session.data.requiresDeviceChoice &&
    (!prejoin || !!props.requiresAccount || !!joinIntent?.requested)
  ) {
    const Shell = prejoin ? PrejoinCallShell : ConnectedCallShell;
    return (
      <Shell
        {...props}
        leaveHref={leaveHref}
        meetingName={meetingName}
        token={session.data.token}
        realtimeUrl={session.data.realtimeUrl}
        deviceId={deviceId ?? undefined}
      />
    );
  }
  // A connection failure keeps the stage with Retry inline; sign-in, access
  // and removal outcomes keep their own screens.
  if (prejoin && !choice && (!errorKey || errorKey === 'startup_unavailable'))
    return (
      <PrejoinConnecting
        error={
          errorKey && !session.isFetching
            ? { message: t(errorKey), onRetry: retry }
            : undefined
        }
      />
    );
  return (
    <CallPreparation
      meetingName={meetingName}
      leaveHref={leaveHref}
      busy={session.isFetching}
      onRetry={retry}
      title={
        choice
          ? t('device_already_joined')
          : errorKey
            ? t('startup_failed')
            : undefined
      }
      description={
        choice ? t('device_choice_hint') : errorKey ? t(errorKey) : undefined
      }
    >
      {choice ? (
        <>
          <Button
            className="w-full pointer-coarse:h-11"
            onClick={() => setMode('switch')}
          >
            <ArrowRightLeft className="size-4" />
            {t('switch_device')}
          </Button>
          <Button
            className="w-full pointer-coarse:h-11"
            variant="outline"
            onClick={() => setMode('additional')}
          >
            <Laptop className="size-4" />
            {t('join_another_device')}
          </Button>
          <p className="text-muted-foreground text-xs">
            {t('device_echo_hint')}
          </p>
        </>
      ) : errorKey === 'startup_sign_in' ? (
        <Button asChild className="w-full pointer-coarse:h-11">
          <Link href={`/login?next=${encodeURIComponent(pathname)}`}>
            {t('startup_sign_in_action')}
          </Link>
        </Button>
      ) : errorKey && startupRefreshable(errorKey) ? (
        <Button
          className="w-full pointer-coarse:h-11"
          disabled={session.isFetching}
          onClick={retry}
        >
          {session.isFetching ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <RefreshCw className="size-4" />
          )}
          {t('connection_refresh')}
        </Button>
      ) : null}
    </CallPreparation>
  );
}
