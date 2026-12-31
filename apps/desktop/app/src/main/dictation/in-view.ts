import type { WebContents, WebFrameMain } from 'electron';
import { isLocked, onLockNews } from '../lock/state.ts';
import { CLOSE_MS, microphone } from './microphone.ts';

type Asked = { mediaTypes?: readonly string[]; mediaType?: string };

/** Sound alone. A request that names the camera as well is refused whole. */
export const isSoundAlone = ({ mediaTypes, mediaType }: Asked): boolean =>
  mediaTypes
    ? mediaTypes.length === 1 && mediaTypes[0] === 'audio'
    : mediaType === 'audio';

/**
 * Ends the listening of a page that the person can't see any more. The page
 * closes the microphone and says so. One that doesn't is loaded again. If that
 * brings no new document either, the process of the page ends.
 */
export function watchMicrophone(
  contents: WebContents,
  isMine: (frame: WebFrameMain | null) => boolean,
  loadAgain: () => void
) {
  let timer: NodeJS.Timeout | undefined;
  const gone = () => {
    clearTimeout(timer);
    timer = undefined;
    microphone.closed();
  };
  const end = () => {
    if (!microphone.isWanted() || contents.isDestroyed()) return;
    microphone.refuse();
    contents.send('pages:quiet');
    timer ??= setTimeout(() => {
      timer = undefined;
      if (!microphone.isOn()) return gone();
      if (contents.isDestroyed()) return;
      loadAgain();
      // It counts as closed only when that document is gone.
      if (microphone.isOn())
        timer = setTimeout(() => {
          if (microphone.isOn() && !contents.isDestroyed())
            contents.forcefullyCrashRenderer();
        }, CLOSE_MS);
    }, CLOSE_MS);
  };
  contents.ipc.on('pages:quiet', ({ senderFrame }) => {
    if (isMine(senderFrame)) gone();
  });
  const stop = onLockNews(() => {
    if (isLocked()) end();
  });
  contents.on('destroyed', () => {
    stop();
    gone();
  });
  return { end, gone };
}
