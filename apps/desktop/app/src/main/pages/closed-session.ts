import { type Session, session, type WebContents } from 'electron';
import { appIn } from '../../shared/apps/apart.ts';
import { isSoundAlone } from '../dictation/in-view.ts';
import { microphone } from '../dictation/microphone.ts';
import { isLocked } from '../lock/state.ts';
import { filterRequests } from '../offline/gate.ts';
import { PAGES_ORIGIN, PAGES_SCHEME, pageFiles, projectAt } from './files.ts';

/** The apps, or what lies over them. There is one view for each at most. */
export type Kind = 'apps' | 'settings' | 'search';
/** The views of these pages that there are now, each with a session of its own. */
export const own: Record<Kind, WebContents | null> = {
  apps: null,
  settings: null,
  search: null,
};

/** Pages of the apps that Settings or the search lies over now. */
export const behind = new WeakSet<WebContents>();
const OWN_KINDS = new Set(['script', 'stylesheet', 'font', 'image']);
const prepared = new Set<string>();
const files = pageFiles();

/** A session that has no way out of the app. Only one view belongs to it. */
export function closedSession(partition: string, kind: Kind): Session {
  const pages = session.fromPartition(partition, { cache: false });
  if (prepared.has(partition)) return pages;
  prepared.add(partition);
  /** Sound for the page of Chat, and only after a press there. */
  const isListening = (contents: WebContents | null, asked: object) =>
    kind === 'apps' &&
    !isLocked() &&
    contents !== null &&
    contents === own.apps &&
    !behind.has(contents) &&
    appIn(contents.mainFrame.url) === 'chat' &&
    isSoundAlone(asked);
  pages.setPermissionCheckHandler(
    (contents, name, _origin, details) =>
      name === 'media' &&
      isListening(contents, details) &&
      microphone.isWanted()
  );
  pages.setDevicePermissionHandler(() => false);
  // Chromium asks for it under this name only after a click or a key.
  pages.setPermissionRequestHandler((contents, name, reply, details) =>
    reply(
      details.isMainFrame &&
        projectAt(details.requestingUrl) !== undefined &&
        (name === 'media'
          ? isListening(contents, details) && microphone.take()
          : name === 'clipboard-sanitized-write' &&
            !isLocked() &&
            contents === own[kind])
    )
  );
  pages.on('will-download', (event) => event.preventDefault());
  // WebRTC may still use TCP through a relay. This proxy leads nowhere.
  void pages.setProxy({
    mode: 'fixed_servers',
    proxyRules: 'http://127.0.0.1:1',
    proxyBypassRules: '<-loopback>',
  });
  filterRequests(pages, (details, reply) => {
    const { url, resourceType, frame, webContentsId } = details;
    const mine = own[kind];
    const isOurs =
      mine !== null &&
      !mine.isDestroyed() &&
      webContentsId === mine.id &&
      (resourceType === 'mainFrame'
        ? projectAt(url) !== undefined
        : frame === mine.mainFrame &&
          url.startsWith(`${PAGES_ORIGIN}/`) &&
          OWN_KINDS.has(resourceType));
    reply({ cancel: !isOurs });
  });
  pages.protocol.handle(PAGES_SCHEME, ({ url }) => files(url));
  return pages;
}
