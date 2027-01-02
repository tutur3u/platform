import {
  BaseWindow,
  dialog,
  type Session,
  systemPreferences,
  type WebContents,
} from 'electron';
import { CHANNEL, type Channel } from '../shared/news/entries.ts';
import { account } from './active-account.ts';
import { openInSystemBrowser } from './computer.ts';
import { saveDownload } from './downloads.ts';
import { keepOffLocalNetwork } from './local-network.ts';
import { isLocked, whileOpen } from './lock/state.ts';
import { keepSignInSafe } from './native-login/keyring.ts';
import { isQuiet } from './offline/gate.ts';
import { shareNotice } from './meet-call.ts';
import { startScreenShare } from './screen-share/start.ts';
import { isPermissionAllowed } from './permissions.ts';
import type { Strings } from './strings.ts';

/** macOS keeps its own consent per app; ask before Chromium opens a device. */
async function hasSystemAccess(
  mediaTypes: readonly string[]
): Promise<boolean> {
  if (process.platform !== 'darwin') return true;
  if (
    mediaTypes.includes('video') &&
    !(await systemPreferences.askForMediaAccess('camera'))
  )
    return false;
  return (
    !mediaTypes.includes('audio') ||
    systemPreferences.askForMediaAccess('microphone')
  );
}

/** Meet treats a refusal as a cancelled picker, so say why nothing happens. */
function screenSharingNotice(
  text: Strings,
  foreground: Foreground,
  channel: Channel
) {
  const message =
    channel === 'stable'
      ? text.screenSharingNotInVersion
      : text.screenSharingTitle;
  let open = false;
  return async (contents: WebContents, requestingUrl: string) => {
    if (open || contents.isDestroyed() || !contents.isFocused()) return;
    const window = BaseWindow.getFocusedWindow();
    const page = contents.getURL();
    const notice = shareNotice(page, requestingUrl);
    if (!window || !notice) return;
    const { link } = notice;
    const frame = contents.mainFrame;
    let left = false;
    const invalidate = (event: {
      isMainFrame: boolean;
      isSameDocument: boolean;
    }) => {
      if (event.isMainFrame && !event.isSameDocument) left = true;
    };
    const current = () =>
      !left &&
      !isLocked() &&
      !contents.isDestroyed() &&
      !window.isDestroyed() &&
      window.isVisible() &&
      contents.mainFrame === frame &&
      contents.getURL() === page &&
      foreground.isWanted(contents);
    open = true;
    contents.on('did-start-navigation', invalidate);
    try {
      await whileOpen(async (signal) => {
        if (!(await foreground.inFront(contents)) || !current()) return;
        if (!link) {
          await dialog.showMessageBox(window, {
            type: 'info',
            message,
            detail: text.screenSharingBody,
            signal,
          });
          return;
        }
        const { response } = await dialog.showMessageBox(window, {
          type: 'question',
          message,
          detail: text.screenSharingBody + '\n\n' + link,
          buttons: [text.linkStay, text.screenSharingOpen],
          cancelId: 0,
          defaultId: 0,
          signal,
        });
        if (response !== 1 || signal.aborted || !current()) return;
        if (await foreground.inFront(contents)) {
          if (!signal.aborted && current()) openInSystemBrowser(link);
        }
      }, undefined);
    } finally {
      contents.removeListener('did-start-navigation', invalidate);
      open = false;
    }
  };
}

/** Which page the person has in front of them. */
export type Foreground = {
  isWanted(contents: WebContents): boolean;
  inFront(contents: WebContents): Promise<boolean>;
};

/** The screen is only for a Meet call, by the app's own panel. */
export function hardenSession(
  session: Session,
  text: Strings,
  foreground: Foreground,
  channel: Channel = CHANNEL
): void {
  const explainScreenSharing = screenSharingNotice(text, foreground, channel);
  const screenShare = startScreenShare(
    session,
    text,
    foreground,
    undefined,
    undefined,
    channel
  );
  session.setPermissionCheckHandler(
    (contents, permission, requestingOrigin) =>
      !isLocked() &&
      isPermissionAllowed({
        permission,
        pageUrl: contents?.getURL(),
        requestingUrl: requestingOrigin,
      }) &&
      (permission !== 'media' ||
        (contents !== null && foreground.isWanted(contents)))
  );

  session.setPermissionRequestHandler(
    (contents, permission, callback, details) => {
      if (isLocked()) return callback(false);
      const allowed = isPermissionAllowed({
        permission,
        pageUrl: contents.getURL(),
        requestingUrl: details.requestingUrl,
      });
      if (permission === 'display-capture') {
        const { isMainFrame, requestingUrl } = details;
        if (screenShare)
          return screenShare.permit(
            contents,
            { isMainFrame, requestingUrl },
            callback
          );
        callback(false);
        if (details.isMainFrame) {
          void explainScreenSharing(contents, details.requestingUrl).catch(
            () => {}
          );
        }
        return;
      }
      if (!allowed || permission !== 'media') return callback(allowed);
      const mediaTypes =
        'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
      // Never for a page out of sight. One still opening waits for its turn.
      const mayOpen = async () =>
        (await foreground.inFront(contents)) &&
        (await hasSystemAccess(mediaTypes)) &&
        (await foreground.inFront(contents));
      mayOpen().then(callback, () => callback(false));
    }
  );

  session.setDevicePermissionHandler(() => false);
  // Its box would show the name of a file over the locked window.
  session.on('will-download', (event, item) => {
    if (isLocked() || isQuiet()) event.preventDefault();
    else saveDownload(event, item);
  });
}

/** The rules for the store of every account, before a page opens in it. */
export function prepareAccounts(text: Strings, foreground: Foreground): void {
  keepSignInSafe(account);
  account.prepare((web) => {
    keepOffLocalNetwork(web);
    hardenSession(web, text, foreground);
  });
}
