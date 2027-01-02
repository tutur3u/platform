'use client';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useScreenShareOptions } from '../hooks/use-screen-share-options';
import type { ScreenShareControlsProps } from '../hooks/use-screen-sharing';
import { isDesktopShell } from '../hooks/use-share-window';
import { StageScreenAudio } from './call-stage-overlays';
import { ShareBar } from './share-bar';
import { ShareWindow } from './share-window';

/** Everything this person has while sharing: the bar and the floating window. */
export function ScreenShareControls({
  room,
  busy,
  devices,
  shareWindow,
  onSwitch,
}: ScreenShareControlsProps) {
  const { screenStream } = room;
  const options = useScreenShareOptions(screenStream);
  const { opened, open, supported } = shareWindow;
  // The page that fills the window is gone once the call has ended.
  useEffect(() => () => opened?.close(), [opened]);
  if (isDesktopShell()) return <StageScreenAudio stream={screenStream} />;
  return (
    <>
      {screenStream && (
        <ShareBar
          busy={busy}
          onOpenWindow={supported && !opened ? () => void open() : undefined}
          onStop={devices.onStop}
          onSwitch={onSwitch}
          options={options}
        />
      )}
      {opened &&
        createPortal(
          <ShareWindow
            devices={devices}
            options={options}
            room={room}
            shareWindow={shareWindow}
          />,
          opened.document.body
        )}
    </>
  );
}
