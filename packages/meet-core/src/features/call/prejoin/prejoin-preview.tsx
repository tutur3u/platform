'use client';

import { Headphones, Mic, MicOff, Video, VideoOff } from '@tuturuuu/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { startMicrophoneMeter } from '../lib/lobby-media';
import {
  LobbyDevicePickers,
  LobbyMicMeter,
} from '../components/lobby-controls';
import { personInitial } from '../lib/person-initials';
import type { PrejoinCapture } from './use-prejoin-capture';

/** Owns the meter level so sampling re-renders only the meter. */
function LiveMicMeter({
  audioEnabled,
  stream,
}: {
  audioEnabled: boolean;
  stream: MediaStream | null;
}) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!stream) return;
    return startMicrophoneMeter(stream, setLevel);
  }, [stream]);
  return <LobbyMicMeter audioEnabled={audioEnabled} level={level} />;
}

/** Camera preview with the mic, camera and device controls on its edge. */
export function PrejoinPreview({
  capture,
  avatarUrl,
  name,
  viewer = false,
  presenceOnly = false,
  onPresenceChange,
  className,
}: {
  capture: PrejoinCapture;
  avatarUrl?: string;
  name: string;
  viewer?: boolean;
  presenceOnly?: boolean;
  /** Set for the host, who can switch the room between media and presence only. */
  onPresenceChange?: (enabled: boolean) => void;
  className?: string;
}) {
  const t = useTranslations('meet.call');
  const videoRef = useRef<HTMLVideoElement>(null);
  const { previewStream, handedOff, blocked } = capture;
  useEffect(() => {
    const element = videoRef.current;
    if (element && element.srcObject !== previewStream)
      element.srcObject = previewStream;
  }, [previewStream]);
  // While the room's role is still unknown the local preview stays usable;
  // nothing reaches the room until it is known.
  const locked = handedOff || blocked;
  const initial = personInitial(name);
  return (
    <section
      aria-label={t('prejoin.preview')}
      className={cn('min-w-0 space-y-2', className)}
    >
      {/* 16:9 is the smallest shape below `lg`; spare height makes it taller. */}
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-muted ring-1 ring-border max-lg:shrink-0 max-lg:grow sm:max-lg:[@media(max-height:32rem)]:aspect-auto sm:max-lg:[@media(max-height:32rem)]:min-h-0 sm:max-lg:[@media(max-height:32rem)]:flex-1">
        {previewStream ? (
          <video
            autoPlay
            className="size-full -scale-x-100 object-contain"
            muted
            playsInline
            ref={videoRef}
          />
        ) : (
          <div className="grid size-full place-items-center px-4 pb-12 text-center text-muted-foreground text-sm">
            <div className="grid justify-items-center gap-3 sm:max-lg:[@media(max-height:32rem)]:gap-1">
              <Avatar className="size-16 sm:size-20 sm:max-lg:[@media(max-height:32rem)]:size-11">
                <AvatarImage alt="" src={avatarUrl} />
                <AvatarFallback className="bg-background font-medium text-xl">
                  {initial}
                </AvatarFallback>
              </Avatar>
              <p>
                {presenceOnly
                  ? t('presence_only')
                  : (capture.previewError ?? t('camera_is_off'))}
              </p>
            </div>
          </div>
        )}
        {(!presenceOnly || onPresenceChange) && (
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-linear-to-t from-background/70 via-background/20 to-transparent p-3">
            {handedOff || presenceOnly ? (
              <div aria-hidden="true" className="h-9" />
            ) : (
              <LiveMicMeter
                audioEnabled={capture.audioEnabled}
                stream={capture.micStream}
              />
            )}
            <div className="flex items-center gap-2">
              {!presenceOnly && (
                <>
                  <Button
                    aria-label={
                      viewer
                        ? t('viewer_mic_unavailable')
                        : t(capture.audioEnabled ? 'mute' : 'unmute')
                    }
                    aria-pressed={!capture.audioEnabled}
                    className={cn(
                      'size-10 rounded-full pointer-coarse:size-11',
                      !capture.audioEnabled &&
                        'bg-dynamic-red text-white hover:bg-dynamic-red/90'
                    )}
                    disabled={locked}
                    onClick={capture.toggleAudio}
                    size="icon"
                    type="button"
                    variant={capture.audioEnabled ? 'secondary' : 'default'}
                  >
                    {capture.audioEnabled ? (
                      <Mic aria-hidden="true" className="size-5" />
                    ) : (
                      <MicOff aria-hidden="true" className="size-5" />
                    )}
                  </Button>
                  <Button
                    aria-label={
                      viewer
                        ? t('viewer_camera_unavailable')
                        : t(capture.videoEnabled ? 'camera_off' : 'camera_on')
                    }
                    aria-pressed={!capture.videoEnabled}
                    className={cn(
                      'size-10 rounded-full pointer-coarse:size-11',
                      !capture.videoEnabled &&
                        'bg-dynamic-red text-white hover:bg-dynamic-red/90'
                    )}
                    disabled={locked}
                    onClick={capture.toggleVideo}
                    size="icon"
                    type="button"
                    variant={capture.videoEnabled ? 'secondary' : 'default'}
                  >
                    {capture.videoEnabled ? (
                      <Video aria-hidden="true" className="size-5" />
                    ) : (
                      <VideoOff aria-hidden="true" className="size-5" />
                    )}
                  </Button>
                </>
              )}
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    aria-label={t('prejoin.devices')}
                    className="size-10 rounded-full pointer-coarse:size-11"
                    disabled={handedOff}
                    size="icon"
                    type="button"
                    variant="secondary"
                  >
                    <Headphones aria-hidden="true" className="size-5" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  className="w-[min(20rem,calc(100vw-2rem))] space-y-3"
                >
                  {onPresenceChange && (
                    <Label className="flex items-center justify-between gap-3 text-sm">
                      {t('presence_only')}
                      <Switch
                        checked={presenceOnly}
                        disabled={handedOff}
                        onCheckedChange={onPresenceChange}
                      />
                    </Label>
                  )}
                  {!presenceOnly && (
                    <LobbyDevicePickers
                      audioDeviceId={capture.audioDeviceId}
                      devices={capture.devices}
                      onAudioDeviceChange={capture.setAudioDeviceId}
                      onOutputDeviceChange={capture.setOutputDeviceId}
                      onVideoDeviceChange={capture.setVideoDeviceId}
                      outputDeviceId={capture.outputDeviceId}
                      videoDeviceId={capture.videoDeviceId}
                    />
                  )}
                </PopoverContent>
              </Popover>
            </div>
          </div>
        )}
      </div>
      {capture.micError && !capture.audioEnabled ? (
        <output className="block text-muted-foreground text-xs">
          {capture.micError}
        </output>
      ) : null}
    </section>
  );
}
