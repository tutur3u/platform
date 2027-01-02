'use client';
import {
  AudioLines,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type ComponentType, useEffect, useMemo, useRef } from 'react';
import type { ScreenShareOptions } from '../hooks/use-screen-share-options';
import {
  SHARE_WINDOW_SIZES,
  type ShareWindowState,
} from '../hooks/use-share-window';
import { useSpeakingMicrophones } from '../hooks/use-speaking-microphones';
import { selectOthers } from '../lib/call-state';
import { meetParticipantName } from '../lib/participant-identity';
import type { MeetRoomController } from '../lib/room-controller';

/** One picture without its sound, which the page itself plays. */
function Picture({
  track,
  className,
}: {
  track: MediaStreamTrack;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = new MediaStream([track]);
  }, [track]);
  return (
    <video
      autoPlay
      className={cn('size-full object-cover', className)}
      muted
      playsInline
      ref={ref}
    />
  );
}

/** A native title: a tooltip would open in the page instead of this window. */
function IconButton({
  icon: Icon,
  label,
  off,
  quiet,
  disabled,
  onClick,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  /** Switched off, such as a muted microphone. */
  off?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      aria-label={label}
      className={cn('shrink-0', quiet ? 'size-7' : 'size-8')}
      disabled={disabled}
      onClick={onClick}
      shape="pill"
      size="icon"
      title={label}
      type="button"
      variant={off ? 'default' : quiet ? 'ghost' : 'outline'}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Button>
  );
}

export type ShareDevices = {
  micOn: boolean;
  onMicrophone: () => void;
  onCamera: () => void;
  onStop: () => void;
};

/**
 * What the floating window shows: who speaks, the shared picture, this person's
 * camera and the others whose camera is on. Its buttons take it from everything
 * to only the controls, which stay in view at any height.
 */
export function ShareWindow({
  room,
  options,
  shareWindow: { size, resize },
  devices,
}: {
  room: MeetRoomController;
  options: ScreenShareOptions;
  shareWindow: Pick<ShareWindowState, 'size' | 'resize'>;
  devices: ShareDevices;
}) {
  const t = useTranslations('meet.call');
  const { state, remoteMedia, media, localStream, screenStream } = room;
  const people = useMemo(
    () =>
      selectOthers(state).map((person) => ({
        id: person.userId,
        name: meetParticipantName(person.displayName, person),
        microphone: person.media.audioEnabled
          ? remoteMedia[person.userId]?.audio
          : undefined,
        camera: person.media.videoEnabled
          ? remoteMedia[person.userId]?.video
          : undefined,
      })),
    [state, remoteMedia]
  );
  const speaking = useSpeakingMicrophones(
    useMemo(
      () =>
        people.flatMap(({ microphone }) => (microphone ? [microphone] : [])),
      [people]
    )
  );
  const speaks = ({ microphone }: (typeof people)[number]) =>
    !!microphone && speaking.has(microphone);
  const speaker = people.find(speaks);
  const shared = screenStream?.getVideoTracks()[0];
  const own = media.videoEnabled ? localStream?.getVideoTracks()[0] : undefined;
  const step = SHARE_WINDOW_SIZES.indexOf(size);
  const go = (by: number) => {
    const next = SHARE_WINDOW_SIZES[step + by];
    if (next) resize(next);
  };
  const { sound, toggleSound } = options;
  return (
    <main
      className="flex h-dvh flex-col gap-2 overflow-hidden bg-card p-2 text-card-foreground text-xs"
      data-size={size}
    >
      <header className="flex shrink-0 items-center gap-1">
        <p className="mr-auto flex min-w-0 items-center gap-1 rounded-full bg-accent px-2 py-0.5 font-semibold">
          {speaker && (
            <AudioLines
              aria-hidden="true"
              className="size-3.5 shrink-0 text-primary"
            />
          )}
          <span className="truncate">
            {speaker?.name ?? t(shared ? 'share_now' : 'share_choosing')}
          </span>
        </p>
        <IconButton
          disabled={step === 0}
          icon={Minimize2}
          label={t('share_window_less')}
          onClick={() => go(-1)}
          quiet
        />
        <IconButton
          disabled={step === SHARE_WINDOW_SIZES.length - 1}
          icon={Maximize2}
          label={t('share_window_more')}
          onClick={() => go(1)}
          quiet
        />
      </header>
      {size === 'large' && shared && (
        <div
          aria-label={t('share_preview')}
          className="h-32 min-h-0 shrink overflow-hidden rounded-lg bg-accent"
          role="img"
        >
          <Picture className="object-contain" track={shared} />
        </div>
      )}
      {size !== 'small' && (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
          {own && (
            <div
              className="h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-accent"
              title={t('you')}
            >
              <Picture className="-scale-x-100" track={own} />
            </div>
          )}
          {people.map(
            (person) =>
              person.camera && (
                <div
                  className={cn(
                    'relative aspect-video shrink-0 overflow-hidden rounded-lg bg-accent',
                    speaks(person) && 'border-2 border-primary'
                  )}
                  key={person.id}
                >
                  <Picture track={person.camera} />
                  <span className="absolute bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded bg-card/85 px-1.5 font-semibold">
                    {person.name}
                  </span>
                </div>
              )
          )}
        </div>
      )}
      <footer className="mt-auto flex shrink-0 items-center gap-1.5">
        <IconButton
          icon={devices.micOn ? Mic : MicOff}
          label={t(devices.micOn ? 'mute' : 'unmute')}
          off={!devices.micOn}
          onClick={devices.onMicrophone}
        />
        <IconButton
          icon={media.videoEnabled ? Video : VideoOff}
          label={t(media.videoEnabled ? 'camera_off' : 'camera_on')}
          off={!media.videoEnabled}
          onClick={devices.onCamera}
        />
        {sound !== 'none' && (
          <IconButton
            icon={sound === 'on' ? Volume2 : VolumeX}
            label={t(sound === 'on' ? 'share_sound_off' : 'share_sound_on')}
            off={sound === 'off'}
            onClick={toggleSound}
          />
        )}
        {shared && (
          <Button
            className="min-w-0 flex-1"
            onClick={devices.onStop}
            shape="pill"
            size="sm"
            type="button"
          >
            <span className="truncate">{t('stop_sharing')}</span>
          </Button>
        )}
      </footer>
    </main>
  );
}
