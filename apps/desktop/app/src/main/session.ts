import {
  desktopCapturer,
  type DesktopCapturerSource,
  Menu,
  type Session,
  systemPreferences,
  webContents,
} from 'electron';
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

async function chooseSource(
  text: Strings
): Promise<DesktopCapturerSource | null> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 0, height: 0 },
  });
  if (sources.length === 0) return null;
  return new Promise((resolve) => {
    Menu.buildFromTemplate(
      sources.map((source) => ({
        label: source.name || text.entireScreen,
        click: () => resolve(source),
      }))
    ).popup({
      // macOS reports the close before the click that caused it.
      callback: () => setTimeout(() => resolve(null), 500),
    });
  });
}

export function hardenSession(session: Session, text: Strings): void {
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
      if (!allowed || permission !== 'media') return callback(allowed);
      const mediaTypes =
        'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
      hasSystemAccess(mediaTypes).then(callback, () => callback(false));
    }
  );

  session.setDevicePermissionHandler(() => false);

  // Electron's `useSystemPicker` answers a request without running this
  // handler, so it would also offer screen capture to pages outside Meet.
  session.setDisplayMediaRequestHandler(async (request, callback) => {
    const page = request.frame && webContents.fromFrame(request.frame);
    const allowed =
      request.videoRequested &&
      isPermissionAllowed({
        permission: 'display-capture',
        pageUrl: page?.getURL(),
        requestingUrl: request.securityOrigin,
      });
    try {
      const video = allowed ? await chooseSource(text) : null;
      callback(video ? { video } : null);
    } catch {
      // The frame that asked is already gone, so nobody waits for an answer.
    }
  });
}
