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
  const [switching, setSwitching] = useState(false);
  // A picker for something else does not outlive the share it replaces.
  const shareWindow = useShareWindow(
    !left && (room.media.screenEnabled || (busy && !switching))
  );
  const switchShare = async () => {
    setSwitching(true);
    try {
      await room.switchScreenShare();
    } finally {
      setSwitching(false);
    }
  };
  return {
    /** For `CallControlDock`, whose button starts a share. */
    dock: {
      busyDevices,
      runMediaAction: run,
      onShareStart: () => void shareWindow.open(),
    },
    /** For `ScreenShareControls`. */
    controls: {
      room,
      busy,
      shareWindow,
      devices: callDevicePresses(room, sharedAudio, run),
      onSwitch: () => run(switchShare, 'screen'),
    },
  };
}

export type ScreenShareControlsProps = ReturnType<
  typeof useScreenSharing
>['controls'];
