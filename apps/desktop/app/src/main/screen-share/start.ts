import { fileURLToPath } from 'node:url';
import { ipcMain, type Session, type WebContents } from 'electron';
import type { Channel } from '../../shared/news/entries.ts';
import type { Foreground } from '../session.ts';
import type { Strings } from '../strings.ts';
import { canShareScreen, canShareSound } from './rules.ts';
import { ScreenShare } from './share.ts';

type PageEvent = Electron.IpcMainEvent;

/** One for each account store; a page reaches only that of its own. */
const shares = new WeakMap<Session, ScreenShare>();
let isListening = false;

/** What the pages say. Only a page itself is heard, never a frame in it. */
function listen(): void {
  if (isListening) return;
  isListening = true;
  const on = (
    channel: string,
    hear: (share: ScreenShare, page: WebContents, values: unknown[]) => unknown,
    /** For a page that waits for an answer, where nobody gives one. */
    otherwise: unknown = null
  ) =>
    ipcMain.on(channel, (event: PageEvent, ...values: unknown[]) => {
      const { sender, senderFrame } = event;
      const share = shares.get(sender.session);
      const isPage = senderFrame && senderFrame === sender.mainFrame;
      event.returnValue =
        share && isPage ? hear(share, sender, values) : otherwise;
    });
  on('share:ask', (share, page) => share.ask(page), 0);
  on('share:started', (share, page) => share.started(page));
  on(
    'share:failed',
    (share, page, [id, name, message]) =>
      share.failed(page, id, String(name), String(message).slice(0, 200)),
    'failed'
  );
  on('share:ended', (share, page) => share.ended(page));
  on('share:hidden', (share, page, [request]) => share.hidden(page, request));
  on('share:height', (share, page, [value]) => share.fit(page, value));
  on('share:sound', (share, page, [isOn]) => share.sound(page, isOn));
  on('share:press-sound', (share, page) => share.pressSound(page));
  on('share:meet', (share, page, [value]) => share.meet(page, value));
}

/** Null where nothing can be shared: every capture stays refused there. */
export function startScreenShare(
  session: Session,
  text: Strings,
  foreground: Foreground,
  platform: string = process.platform,
  version: string = process.getSystemVersion?.() ?? '',
  channel?: Channel
): ScreenShare | null {
  if (!canShareScreen(platform, version, channel)) return null;
  const share = new ScreenShare(text, foreground, canShareSound(version));
  shares.set(session, share);
  listen();
  session.registerPreloadScript({
    type: 'frame',
    filePath: fileURLToPath(
      new URL('../../preload/screen-share.cjs', import.meta.url)
    ),
  });
  session.setDisplayMediaRequestHandler((request, callback) => {
    void share.choose(request, callback);
  });
  return share;
}
