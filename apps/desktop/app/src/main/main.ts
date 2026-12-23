import { join } from 'node:path';
import { app, autoUpdater, Menu, session } from 'electron';
import { AppUse } from './app-use.ts';
import {
  browserName,
  dataName,
  PRODUCT_NAME,
  PROTOCOL_SCHEME,
  SESSION_PARTITION,
  UPDATE_FEED_URL,
  UPDATE_INTERVAL_MS,
} from './config.ts';
import { protocolUrlFromArgv, resolveOpenLink } from './deep-link.ts';
import { keepOffLocalNetwork, neverListenForDevices } from './local-network.ts';
import { menuTemplate } from './menu.ts';
import { PendingLogin } from './oauth.ts';
import { hardenSession } from './session.ts';
import { stringsFor } from './strings.ts';
import { createUpdater } from './updater.ts';
import { type AppWindow, createAppWindow } from './window.ts';

const pendingLogin = new PendingLogin();
let appWindow: AppWindow | null = null;
/** A link that launched the app, held until the window can open it. */
let launchUrl: string | null = null;

function showWindow(initialUrl?: string): void {
  if (appWindow) {
    if (initialUrl) appWindow.open(initialUrl);
    if (appWindow.window.isMinimized()) appWindow.window.restore();
    appWindow.window.show();
    return;
  }
  appWindow = createAppWindow({
    locale: app.getLocale(),
    text: stringsFor(app.getLocale()),
    pendingLogin,
    use: new AppUse(join(app.getPath('userData'), 'app-use.json')),
    ...(initialUrl && { initialUrl }),
  });
  appWindow.window.on('closed', () => {
    appWindow = null;
  });
}

function handleProtocolUrl(raw: string): void {
  if (!app.isReady()) {
    launchUrl = raw;
    return;
  }
  const target = resolveOpenLink(raw) ?? pendingLogin.resolve(raw);
  if (!target) console.warn('[protocol] Ignored an unsupported link');
  showWindow(target ?? undefined);
}

function start(): void {
  // Electron has named the keychain entry by now.
  app.setName(PRODUCT_NAME);
  const text = stringsFor(app.getLocale());
  const webSession = session.fromPartition(SESSION_PARTITION);
  keepOffLocalNetwork(webSession);
  hardenSession(webSession, text, {
    isWanted: (contents) => appWindow?.isWanted(contents) ?? false,
    inFront: async (contents) => (await appWindow?.inFront(contents)) ?? false,
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuTemplate(text, {
        open(app) {
          showWindow();
          appWindow?.openApp(app);
        },
        back: () => appWindow?.back(),
        forward: () => appWindow?.forward(),
        reload: () => appWindow?.reload(),
      })
    )
  );

  if (launchUrl) handleProtocolUrl(launchUrl);
  else showWindow();

  const updater = createUpdater({
    feedUrl: UPDATE_FEED_URL,
    isPackaged: app.isPackaged,
    platform: process.platform,
    loadBackend: () => autoUpdater,
  });
  updater.check();
  setInterval(() => updater.check(), UPDATE_INTERVAL_MS);
}

const name = dataName(app.isPackaged);
app.setName(name);
// A test run brings its own folder.
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', join(app.getPath('appData'), name));
app.userAgentFallback = browserName(app.userAgentFallback);
app.enableSandbox();
neverListenForDevices(app.commandLine);

if (app.requestSingleInstanceLock()) {
  // A packaged bundle declares the scheme; a source checkout must not take it.
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL_SCHEME);
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleProtocolUrl(url);
  });
  app.on('second-instance', (_event, argv) => {
    const url = protocolUrlFromArgv(argv);
    if (url) handleProtocolUrl(url);
    else showWindow();
  });
  app.on('activate', () => showWindow());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  launchUrl = protocolUrlFromArgv(process.argv);
  app.whenReady().then(start, (error: unknown) => {
    console.error('[app] Startup failed', error);
    app.exit(1);
  });
} else {
  app.quit();
}
