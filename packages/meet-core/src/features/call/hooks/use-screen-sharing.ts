'use client';
import { useState } from 'react';
import type { MeetRoomController } from '../lib/room-controller';
import {
  callDevicePresses,
  type useCallMediaActions,
} from './call-media-actions';
import { useShareWindow } from './use-share-window';

/** The floating window and the presses of a share, for `ScreenShareControls`. */
export function useScreenSharing(
  room: MeetRoomController,
  sharedAudio: Parameters<typeof callDevicePresses>[1],
  { busyDevices, runMediaAction }: ReturnType<typeof useCallMediaActions>,
  left: boolean
) {
  const busy = !!busyDevices.screen;
  const run: Parameters<typeof callDevicePresses>[2] = (...action) =>
    void runMediaAction(...action);
  /** The picker of a first choice is open. */
  const [starting, setStarting] = useState(false);
  const sharing = room.media.screenEnabled;
  if (starting && sharing) setStarting(false);
  // Not while a stop or a switch waits for the server: those keep `busy` on.
  const shareWindow = useShareWindow(!left && (sharing || starting));
  const start = async (share: () => Promise<void>) => {
    setStarting(true);
    try {
      await share();
    } finally {
      setStarting(false);
    }
  };
  return {
    /** For `CallControlDock`, whose button starts a share. */
    dock: {
      busyDevices,
      runMediaAction: ((action, device, turnsOff) =>
        run(
          device === 'screen' && !turnsOff ? () => start(action) : action,
          device,
          turnsOff
        )) satisfies typeof run,
      onShareStart: () => void shareWindow.open(),
    },
    /** For `ScreenShareControls`. */
    controls: {
      room,
      busy,
      shareWindow,
      devices: callDevicePresses(room, sharedAudio, run),
      onSwitch: () => run(room.switchScreenShare, 'screen'),
    },
  };
}

export type ScreenShareControlsProps = ReturnType<
  typeof useScreenSharing
>['controls'];
