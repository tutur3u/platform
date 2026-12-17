import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { CallShareFrame } from '../../src/features/call/components/call-short-link-context';
import { ReactionPicker } from '../../src/features/call/components/call-reactions';
import {
  CallStatusCluster,
  CallStatusOptional,
} from '../../src/features/call/components/call-status-cluster';
import {
  ControlBar,
  ControlButton,
} from '../../src/features/call/components/control-bar';
import { MeetingInfoButton } from '../../src/features/call/components/meeting-info-dialog';
import { RoomMiraChip } from '../../src/features/call/components/room-mira-chip';
import { GuestAdmissionStage } from '../../src/features/call/prejoin/guest-admission-stage';
import { PrejoinNameField } from '../../src/features/call/prejoin/prejoin-name-field';
import { PrejoinParticipants } from '../../src/features/call/prejoin/prejoin-participants';
import {
  type PrejoinPhase,
  PrejoinStage,
} from '../../src/features/call/prejoin/prejoin-stage';
import { usePrejoinCapture } from '../../src/features/call/prejoin/use-prejoin-capture';
import { Headphones } from '@tuturuuu/icons';

// The call's real bar, phone header and More menu, and the real pre-join
// stages, for layout checks. Only the room behind them is missing.
const MEETING_ID = '00000000-0000-4000-8000-0000000000c1';
const noop = () => {};

function MiraControl() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <RoomMiraChip
      label="Mira"
      state="off"
      title="Mira"
      open={open}
      onOpenChange={setOpen}
      triggerRef={trigger}
    >
      <p>Mira</p>
    </RoomMiraChip>
  );
}

/** `unread` messages put a badge on Chat. */
export function PhoneCallScene({ unread }: { unread: number }) {
  const t = useTranslations('meet.call');
  const title = t('untitled_meeting');
  return (
    <CallShareFrame
      wsId=""
      meetingId={MEETING_ID}
      accountId="fixture"
      canReadWorkspace={false}
    >
      <main className="min-h-0 flex-1 p-2 sm:p-3">
        <div
          className="size-full rounded-xl border bg-muted"
          data-testid="stage"
        />
      </main>
      <ControlBar
        activePanel={null}
        cameraOn={false}
        handRaised={false}
        micOn
        onLeave={noop}
        onOpenSettings={noop}
        onOpenTranscript={noop}
        onToggleCamera={noop}
        onToggleHand={noop}
        onToggleMic={noop}
        onTogglePanel={noop}
        onToggleRecording={noop}
        onToggleScreen={noop}
        participantCount={12}
        screenOn={false}
        unreadChat={unread}
        waitingCount={0}
        deviceControls={
          <ControlButton
            icon={Headphones}
            label={t('bar.audio')}
            onClick={noop}
          />
        }
        reactionsMenu={<ReactionPicker react={noop} reactEmoji={noop} />}
        roomControls={<MiraControl />}
        status={
          <CallStatusCluster title={title}>
            <CallStatusOptional>
              <div className="contents max-sm:hidden">
                <MeetingInfoButton
                  meetingId={MEETING_ID}
                  title={title}
                  canManage
                  onRenamed={noop}
                />
              </div>
            </CallStatusOptional>
          </CallStatusCluster>
        }
      />
    </CallShareFrame>
  );
}

/**
 * The pre-join stage. `phase` is ready, waiting or error; `guest` shows the
 * name field, and `long` uses the longest names people give.
 */
export function PrejoinScene({
  phase,
  guest,
  long,
}: {
  phase: string | null;
  guest: boolean;
  long: boolean;
}) {
  const t = useTranslations('meet.call');
  const capture = usePrejoinCapture({
    audioDeviceId: '',
    audioEnabled: false,
    outputDeviceId: '',
    videoDeviceId: '',
    videoEnabled: false,
  });
  const name = long ? 'Nguyễn Hoàng Phương Thảo Quỳnh Anh '.repeat(3) : 'Linh';
  const phases: Record<string, PrejoinPhase> = {
    error: {
      kind: 'error',
      label: t('connection_refresh'),
      message: t('join_error_hint'),
    },
    waiting: { kind: 'waiting', label: t('waiting_for_host') },
  };
  return (
    <PrejoinStage
      back={{ label: t('prejoin.back'), onClick: noop }}
      capture={capture}
      fields={
        guest ? (
          <PrejoinNameField
            hint={t('lobby_guest_name_hint')}
            id="prejoin-display-name"
            label={t('your_name')}
            onChange={noop}
            value={name}
          />
        ) : (
          <p className="break-words text-sm">{name}</p>
        )
      }
      name={name}
      onSubmit={noop}
      phase={phases[phase ?? ''] ?? { kind: 'ready', label: t('join_now') }}
      summary={
        <PrejoinParticipants connected participants={[]} waiting={false} />
      }
      title={long ? `${name} weekly planning` : t('untitled_meeting')}
    />
  );
}

/** A guest the host has let in, who still chooses what to share. */
export function GuestConfirmScene() {
  return (
    <GuestAdmissionStage
      phase="confirm"
      name="Linh"
      verified
      fields={null}
      media={[
        { kind: 'microphone', enabled: true, toggle: noop },
        { kind: 'camera', enabled: false, toggle: noop },
      ]}
      joinDisabled={false}
      onJoin={noop}
      onLeave={noop}
    />
  );
}
