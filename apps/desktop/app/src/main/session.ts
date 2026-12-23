import {
  BrowserWindow,
  dialog,
  type Session,
  systemPreferences,
  type WebContents,
} from 'electron';
import { isMeetPage, isPermissionAllowed } from './permissions.ts';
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
function screenSharingNotice(text: Strings): (contents: WebContents) => void {
  let open = false;
  return (contents) => {
    const window = BrowserWindow.fromWebContents(contents);
    if (open || !window) return;
    open = true;
    const closed = () => {
      open = false;
    };
    dialog
      .showMessageBox(window, {
        type: 'info',
        message: text.screenSharingTitle,
        detail: text.screenSharingBody,
      })
      .then(closed, closed);
  };
}

/** Without a display-media handler, Electron refuses every screen capture. */
export function hardenSession(session: Session, text: Strings): void {
  const explainScreenSharing = screenSharingNotice(text);
  session.setPermissionCheckHandler((contents, permission, requestingOrigin) =>
    isPermissionAllowed({
      permission,
      pageUrl: contents?.getURL(),
      requestingUrl: requestingOrigin,
    })
  );

  session.setPermissionRequestHandler(
    (contents, permission, callback, details) => {
      const allowed = isPermissionAllowed({
        permission,
        pageUrl: contents.getURL(),
        requestingUrl: details.requestingUrl,
      });
      if (permission === 'display-capture' && isMeetPage(contents.getURL()))
        explainScreenSharing(contents);
      if (!allowed || permission !== 'media') return callback(allowed);
      const mediaTypes =
        'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
      hasSystemAccess(mediaTypes).then(callback, () => callback(false));
    }
  );

  session.setDevicePermissionHandler(() => false);
}
