import { mayStart } from './older-data.ts';
import { activity } from './update-activity.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, Menu, net, safeStorage, screen } from 'electron';
import { CHANNEL } from '../shared/news/entries.ts';
import { aiModels } from './ai-models/host.ts';
import { AppUse } from './app-use.ts';
import type { AppWindow } from './app-window.ts';
import { BarFold } from './bar-fold.ts';
import { PinFile } from './apps/pin-file.ts';
import { appsTable, teamTables } from './apps/tables.ts';
import { hasUnsent } from './chat/account.ts';
import { guardUnsent } from './chat/unsent-question.ts';
import { chatDisplay } from './chat/display.ts';
import { createChatTable } from './chat/table.ts';
import { startChoices } from './choices/start.ts';
import { openInSystemBrowser } from './computer.ts';
import {
  browserName,
  dataName,
  LUMEN_WINDOW,
  PRODUCT_NAME,
  PROTOCOL_SCHEME,
} from './config.ts';
import { protocolUrlFromArgv, resolveOpenLink } from './deep-link.ts';
import { clearDownloads } from './downloads.ts';
import { accountPages } from './account-pages.ts';
import { plannerRules } from './no-dev.ts';
import { trackerClock, windowOr } from './habits/tracker-clock.ts';
import { accountServices } from './no-val.ts';
import { openLayout } from './home/open-layout.ts';
import { type HomePart, startHome } from './home/start.ts';
import { prepareComputer } from './labs/prepare-computer.ts';
import { LabsFile, labsTable } from './labs/labs-file.ts';
import { neverListenForDevices } from './local-network.ts';
import { settingsLibrary } from './lumen-data/start.ts';
import { stageTable } from './mira-stage/figure.ts';
import { lumenFolder, prepareLumen, STAY } from './lumen-start.ts';
import { type PreparedLock, prepareLock } from './lock/prepare.ts';
import { lockTable } from './lock/table.ts';
import {
  hasQuestion,
  isLocked,
  whenOpen,
  whileOpen,
  whileOpenNow,
} from './lock/state.ts';
import { openKept } from './accounts/kept.ts';
import type { Libraries } from './libraries/libraries.ts';
import { startLibraries } from './libraries/start.ts';
import { keepReady } from './lumen/always.ts';
import type { LumenService } from './lumen/service.ts';
import { menuTemplate } from './menu.ts';
import { NEWS_PLACE, NewsOnce } from './news/news-once.ts';
import { startNotices } from './notices/start.ts';
import { createNotifications } from './notifications/start.ts';
import { gateFetch, guardSessions, isOn as isOffline } from './offline/gate.ts';
import { startOffline } from './offline/start.ts';
import { PendingLogin } from './oauth.ts';
import { pagesHere } from './pages/files.ts';
import { createOwnCalls, signInTable, storeTables } from './pages/own-calls.ts';
import { createOwnPages, type OwnPages } from './pages/own-pages.ts';
import {
  createSearchPages,
  createSettingsPages,
  type OverPages,
  type SettingsPages,
} from './pages/settings-pages.ts';
import { saveTable } from './pages/save-file.ts';
import { LastCopy } from './places/last-copy.ts';
import { speedFile } from './places/speed.ts';
import { type PlacesPart, startPlaces } from './places/start.ts';
import { askToClose, askToLeave, askToOpen } from './questions.ts';
import { isPlainStart } from './plain-start.ts';
import { prepareAccounts } from './session.ts';
import { searchInApp } from './search/in-app.ts';
import { windowFacts } from './settings/facts.ts';
import { SettingsKept } from './settings/kept.ts';
import { visibleForStart } from './settings/engine.ts';
import { visibleLibrary } from './settings/visible-library.ts';
import type { ProfileStore } from './profile/profile.ts';
import { hasNoProfile, settingsAccount } from './settings/profile.ts';
import { settingsTable } from './settings/table.ts';
import { goTo } from './settings/way.ts';
import { SideLists } from './side/lists.ts';
import { chooseFile } from './choose-file.ts';
import { type ChosenPlace, openChosen } from './chosen-place.ts';
import {
  appLanguage,
  appLocale,
  appText as text,
  onLanguage,
} from './language.ts';
import type { UpdateBlock } from './private-update/enrollment.ts';
import { privateUpdates, returnsToLastBuild } from './no-private-update.ts';
import { knownIdle } from './engine/answers.ts';
import { changeTables } from './engine/change-tables.ts';
import type { Question } from './engine/changes.ts';
import { FirstStart } from './this-mac/first-start.ts';
import { type Refusal, refusal, type run } from './this-mac/gate.ts';
import { messageText } from './this-mac/message-text.ts';
import { Notes } from './this-mac/notes.ts';
import { ThisMac } from './this-mac/this-mac.ts';
import { registerOwnScheme } from './this-mac/view.ts';
import { startStores } from './stores.ts';
import { type AppLook, startLook } from './theme/start.ts';
import { lookTable } from './theme/table.ts';
import { ownColour } from './theme/theme.ts';
import { firstBlock } from './updates/blocks.ts';
import { NO_UPDATES, startUpdates, type Updates } from './updates/start.ts';
import { leadsOut } from './url-policy.ts';
import { createAppWindow } from './window.ts';
import { boothsTable } from './worlds/booths.ts';
import { openPlace, type WindowPlace } from './window-place.ts';

const pendingLogin = new PendingLogin();
/** One for all pages that give a list, with a window or without. */
const side = new SideLists();
let appWindow: AppWindow | null = null;
let places: PlacesPart | undefined;
/** The planner stays open while the app runs, with a window or without. */
let planner: { thisMac: ThisMac; notes: Notes } | null = null;
/** Lumen outlives the window. Null when this app has no engine. */
let lumen: LumenService | null | undefined;
/** The app's own pages. They close with the window and open again. */
let pages: OwnPages | null | undefined;
/** Settings, over them and over everything else. */
let settings: SettingsPages | null = null;
/** The search over all apps, which lies there too. Its switch is in Labs. */
let searchBox: { pages: OverPages; isOn(): boolean } | null = null;
/** The app's own Home of the account. Its switch is in Labs. */
let home: HomePart | undefined;
/** Null until the app has started. */
let updates: Updates | null = null;
/** The apps in the bar. Only the app's own pages can change them. */
let pins: PinFile | undefined;
/** The names of the libraries of whoever is signed in. */
let libraries: Libraries | undefined;
/** The name and the picture of whoever is signed in, from the last time. */
let store: ProfileStore | undefined;
/** What was new when somebody last saw it. */
let news: NewsOnce | undefined;
/** The one look of the whole app. It is there before the first window. */
let look: AppLook | undefined;
/** Nobody has chosen how to start. It stays so while no window is open. */
let isChoosing = false;
let computer: ReturnType<typeof prepareComputer> = null;
let showMenu = () => {};
/** Null where the app has no lock. */
let lock: PreparedLock | null = null;
/** Null where the window opens the same way each time. */
let place: WindowPlace | null = null;
/** A link that launched the app, held until the window can open it. */
let launchUrl: string | null = null;
const notices = createNotifications(() => ({
  ...{ appWindow, libraries, settings, pages },
}));

let admitted = false;
function showWindow(initialUrl?: string): void {
  if (!admitted) return;
  if (appWindow) {
    if (initialUrl && !lock?.holds(initialUrl)) appWindow.open(initialUrl);
    if (appWindow.window.isMinimized()) appWindow.window.restore();
    appWindow.window.show();
    return;
  }
  // Until somebody unlocks it, there is no page at all.
  if (lock?.holds(initialUrl)) return lock.showBare();
  planner ??= openPlanner();
  if (LUMEN_WINDOW)
    place ??= openPlace(join(app.getPath('userData'), 'window.json'), screen);
  if (lumen === undefined) lumen = prepareLumen(() => appWindow, refused);
  pages ??= preparePages(planner.thisMac);
  // The planner is only for the Mac so far.
  const firstStart = new FirstStart(
    join(app.getPath('userData'), 'started'),
    process.platform === 'darwin',
    lumenFolder()
  );
  const isNewcomer = !firstStart.isDone;
  chosen = openChosen(app.getPath('userData'));
  appWindow = createAppWindow({
    ...planner,
    lumen: null,
    mayClose: guardUnsent(
      () => appWindow,
      showWindow,
      () => lumen
    ),
    pages,
    ...{ settings, home, pins, places, side, offline },
    search: searchBox,
    locale: appLocale(),
    text,
    pendingLogin,
    choosing(is) {
      isChoosing = is;
      showMenu();
      // Once the page that was chosen has come to the front.
      if (!is && isNewcomer)
        setImmediate(() => firstStart.isDone && showNews(true));
    },
    firstStart,
    use: new AppUse(join(app.getPath('userData'), 'app-use.json')),
    fold: new BarFold(join(app.getPath('userData'), 'sidebar.json')),
    ...{ hasNews: () => news?.hasNews === true, unread: notices.unread },
    libraries: openLibraries(),
    store: (store ??= openKept(app.getPath('userData'), rules.keychain)),
    chosen,
    onHere(here) {
      notices.changed();
      // Its list is that of the other place, so nothing of it may stay.
      for (const one of ['habits', 'track'] as const) pages?.loadAnew(one);
      clock?.clear();
      // At the start the app may still have to lock itself.
      void whenOpen().then(() => clock?.refresh());
    },
    ...(initialUrl && { initialUrl }),
  });
  place?.take(appWindow.window);
  rules.introduce(appWindow.window);
  notices.changed();
  updates?.windowChanged();
  const mine = appWindow;
  const rest = lumen && keepReady(lumen, () => appWindow === mine, tellPages);
  appWindow.window.on('closed', () => {
    rest?.();
    pendingLogin.cancel();
    appWindow = null;
    notices.changed();
    void lumen?.close();
    for (const one of [settings, searchBox?.pages, pages]) void one?.close();
  });
  // Whoever follows a link wants that page. The news waits for the next start.
  if (!isNewcomer && !initialUrl) void whenOpen().then(() => showNews(false));
}

/** Opens "What's new" once after an update, over the page that comes first. */
function showNews(isNewcomer: boolean): void {
  // Also if this person begins with Lumen, or signs in.
  const welcome = isNewcomer ? news?.welcome() : null;
  if (!appWindow || !settings || isLocked() || appWindow.lumenInFront()) return;
  if (settings.isOpen) return;
  const place = isNewcomer ? welcome : news?.next();
  if (!place) return;
  searchBox?.pages.close();
  settings.open(place);
}

/** From the start on, so that a sign-out while the app was closed counts. */
const openLibraries = () =>
  (libraries ??= startLibraries(
    ...([app.getPath('userData'), rules.keychain] as const),
    () => appWindow?.apps.isOffline() ?? false
  ));

/** Decided once, before the folder is chosen, and never again in this run. */
const isPlain = !app.isPackaged || isPlainStart(process);

/** Why the planner and Lumen may not open the data of the person. */
const refusedBy = async (ask?: typeof run): Promise<Refusal | null> =>
  isPlain
    ? refusal(
        {
          isPackaged: app.isPackaged,
          execPath: process.execPath,
          pid: process.pid,
          platform: process.platform,
          env: process.env,
        },
        ask
      )
    : 'arguments';
const refused = () => refusedBy();
/** One alarm for the timers of Track, whichever page is open. */
let clock: ReturnType<typeof trackerClock> | undefined;
let chosen: ChosenPlace | undefined;
const windowNow = () => windowOr(appWindow, chosen);
/** For the planner, Habits and the boards. Only Dev has rules of its own. */
const rules = plannerRules({ refused: refusedBy, keychain: safeStorage });

/** Something changed on this Mac, so whatever page is there asks again. */
function tellPages(reason?: 'account'): void {
  pages?.changed(reason);
  settings?.changed(reason);
  if (reason === 'account') clock?.refresh();
  // It closed when the change began. It may have opened again since then.
  if (reason === 'account') searchBox?.pages.close();
  else searchBox?.pages.changed();
}

/** Asks over the window. Zero, which is no, without one and after a lock. */
const askOver = async (question: Question): Promise<number> => {
  const window = appWindow?.window;
  if (!window) return 0;
  return whileOpen(async (signal) => {
    const box = { ...STAY, ...question, signal };
    return (await dialog.showMessageBox(window, box)).response;
  }, 0);
};

/** Only an app that was built with them has them. Nothing opens yet. */
function preparePages(mac: ThisMac): OwnPages | null {
  const apps = pagesHere();
  if (!apps) return null;
  news = new NewsOnce(join(app.getPath('userData'), 'news.json'));
  const ai = aiModels(lumenFolder(), () => ({ lumen, appWindow, tellPages }));
  pins = new PinFile(join(app.getPath('userData'), 'bar.json'), () => {
    appWindow?.drawBar();
    tellPages();
  });
  const labsAt = join(app.getPath('userData'), 'labs.json');
  const labs: LabsFile = new LabsFile(labsAt, () => {
    if (!labs.isOn('search')) searchBox?.pages.close();
    home?.turned();
    appWindow?.drawBar();
    showMenu();
    tellPages();
  });
  const barPins = pins;
  const homeNow = () => ({ window: appWindow, pages, planner });
  home = startHome(labs, openLibraries, homeNow);
  // Nobody saves in a workspace yet, whatever the mode of an app says.
  const timed =
    CHANNEL === 'dev' ? speedFile(app.getPath('userData')) : undefined;
  // Only the app for trying things out keeps one, until that has proven itself.
  const copy =
    CHANNEL === 'dev'
      ? new LastCopy(join(app.getPath('userData'), 'Last Reads'))
      : undefined;
  places = startPlaces({ maySave: () => false, now: homeNow, timed, copy });
  const { isOn, layoutScope: scope } = home;
  const chosen = new SettingsKept(
    join(app.getPath('userData'), 'settings-kept.json')
  );
  const alarm = trackerClock(app.getPath('userData'), () => pages?.changed());
  clock = alarm;
  const { val, kept, library, chat } = accountServices(
    () => lumen ?? null,
    () => searchBox?.pages.close(),
    tellPages,
    () => appWindow,
    isPlain,
    accountPages({
      pages: () => pages,
      settings: () => settings,
      isPlaced: (app) => places?.shows(app) === true,
      clock: alarm,
      tell: tellPages,
    })
  );
  const mayStart = () => !isLocked() && visibleForStart(appWindow);
  const localLibrary = visibleLibrary(
    library,
    () => pages,
    () => settings,
    mayStart
  );
  const homeLayout = openLayout(app.getPath('userData'), mac, kept, scope);
  const habits = rules.habits(
    app.getPath('userData'),
    kept,
    isOn,
    homeLayout.open,
    windowNow,
    alarm.watch
  );
  alarm.attach(habits);
  /** One list for all views. `pages/apart.ts` says which of them reaches what. */
  const host = {
    calls: createOwnCalls(
      [
        ...storeTables(mac, () => appWindow?.apps.isSignedIn() === true),
        rules.guard(homeLayout),
        habits,
        ...startStores(rules, () => appWindow?.window ?? null),
        saveTable({
          choose: (name, extensions) => chooseFile(appWindow, name, extensions),
        }),
        signInTable(() => appWindow?.openApp('user')),
        appsTable(() => appWindow?.apps ?? null, pins),
        boothsTable((address, options) => gateFetch(net, address, options)),
        ...(look ? [lookTable(look)] : []),
        lockTable(() => lock?.setting ?? null),
        startChoices(
          app.getPath('userData'),
          () => appWindow?.apps.isOffline() ?? false,
          () => appWindow?.apps.isHere() ?? true,
          () => pages?.changed()
        ),
        ...settingsAccount(() => hasNoProfile(appWindow?.apps, kept.person())),
        places.table,
        settingsTable({
          facts: () =>
            windowFacts(appWindow, updates?.control.read() ?? NO_UPDATES, {
              lumen: false,
              engine: lumen != null,
              running: lumen?.session != null,
              disabled: lumen?.disabled,
            }),
          kept: chosen,
          close: () => settings?.close(),
          go: (way) => goTo(way, appWindow),
          fold: (isFolded) => appWindow?.sidebar.fold(isFolded),
          offline: (on) => offline.turn(on),
          needsConnection() {
            if (!isOffline()) return false;
            offline.ask();
            return true;
          },
          updates: () => updates?.control ?? null,
          exportCopy: () => void appWindow?.desk().exportCopy(),
        }),
        labsTable(labs, computer),
        stageTable({ isOn: () => labs.isOn('stage') }),
        ...val,
        home.table,
        searchInApp({
          mac,
          isOn: () => labs.isOn('search'),
          window: () => appWindow,
          close: () => searchBox?.pages.close(),
          order: (place) => barPins.list(place),
          isStopped: (one) => offline.ask(one),
        }),
        ...teamTables(() => ({ appWindow, pages, tellPages })),
        startNotices(
          app.getPath('userData'),
          () => appWindow?.apps.isOffline() ?? false,
          () => appWindow?.apps.isHere() ?? true
        ),
        notices.table,
        chatDisplay(chosen, () => tellPages()),
        createChatTable({
          engine: () => lumen?.session ?? null,
          start: localLibrary.start,
          samples: false,
          canAsk: () => appWindow?.acceptsQuestions?.() === true,
          isOpen: () => !isLocked(),
          maySend: async () => (await lumen?.maySend()) ?? false,
          ask: askOver,
          get language() {
            return appLanguage();
          },
          preferred: ai.preferred,
          ...chat,
        }),
        ...localLibrary.tables(),
        ...changeTables({
          ...{ library, start: localLibrary.start, ask: askOver },
          language: appLanguage,
          pages: () => pages,
          settings: () => settings,
        }),
        ...settingsLibrary(library, () => ({ appWindow, pages })),
        ...ai.tables,
      ],
      () => !isLocked()
    ),
    // A page may show texts from elsewhere, so the person sees the address.
    openLink(url: string) {
      const address = leadsOut(url);
      if (!address || !appWindow) return;
      askToOpen(appWindow.window, text, address).then(
        (yes) => yes && openInSystemBrowser(address),
        // The window has closed during the question.
        () => {}
      );
    },
  };
  settings = createSettingsPages({
    ...host,
    changed: () => appWindow?.settingsChanged(),
    opened(at) {
      if (at === NEWS_PLACE) news?.seen();
    },
  });
  searchBox = {
    pages: createSearchPages({
      ...host,
      changed: () => appWindow?.settingsChanged(),
    }),
    isOn: () => labs.isOn('search'),
  };
  return createOwnPages({
    ...host,
    apps,
    colour: ownColour(),
    side,
    leaves: () => !appWindow || askToLeave(appWindow.window, text),
    closes: async () => !appWindow || askToClose(appWindow.window, text),
    changed() {
      appWindow?.coverChanged();
    },
  });
}

/** Opens nothing yet. It looks at the disk when somebody asks for it. */
function openPlanner(): { thisMac: ThisMac; notes: Notes } {
  const { names } = messageText(appLanguage());
  const thisMac = new ThisMac({
    places: rules.places(join(app.getPath('userData'), 'This Mac')),
    keychain: rules.keychain,
    now: () => new Date(),
    names,
    refused: rules.refused,
    copyFailed() {
      console.warn('[this-mac] The copy of today could not be made');
      notes.copyFailed();
    },
    letGo: () => searchBox?.pages.close(),
  });
  const notes = new Notes(thisMac, Date.now, {
    dismissed: () => look?.signInBanner.dismissed() ?? false,
    dismiss: () => look?.signInBanner.dismiss(),
  });
  // Closing it properly folds the log into the database.
  app.on('will-quit', () => thisMac.close());
  return { thisMac, notes };
}

function handleProtocolUrl(raw: string): void {
  if (!admitted || !app.isReady()) {
    launchUrl = raw;
    return;
  }
  const target = resolveOpenLink(raw) ?? pendingLogin.resolve(raw);
  if (!target) console.warn('[protocol] Ignored an unsupported link');
  showWindow(target ?? undefined);
}

function updateBlocked(): false | UpdateBlock {
  const engine = lumen?.session;
  return firstBlock({
    chooser: isChoosing,
    computer: computer?.blocksUpdate ?? false,
    engine: !!engine && !knownIdle(engine),
    draft: hasUnsent(),
  });
}

async function begin() {
  if (!(await mayStart(app.getPath('userData'), text))) {
    app.quit();
    return;
  }
  admitted = true;
  start();
}

function start(): void {
  activity.watch(app);
  // Electron has named the keychain entry by now.
  app.setName(PRODUCT_NAME);
  // Before anything is drawn, so that the first window has the chosen look.
  look = startLook(() => appWindow?.window ?? null);
  look.onChange(tellPages);
  clearDownloads();
  prepareAccounts(text, {
    isWanted: (contents) => appWindow?.isWanted(contents) ?? false,
    inFront: async (contents) => (await appWindow?.inFront(contents)) ?? false,
  });

  const choosing = () => isChoosing;
  computer = prepareComputer(isPlain, refused, choosing, () => showMenu());
  const { thisMac, notes } = (planner ??= openPlanner());
  if (lumen === undefined) lumen = prepareLumen(() => appWindow, refused);
  pages ??= preparePages(thisMac);
  openLibraries();
  lock = prepareLock({
    about: () => text.about,
    file: join(app.getPath('userData'), 'app-lock.json'),
    // Not at the very first start, and never in a test of a release.
    mayOffer:
      app.isPackaged &&
      !app.commandLine.hasSwitch('user-data-dir') &&
      existsSync(join(app.getPath('userData'), 'started')),
    window: () => appWindow?.window ?? null,
    show: showWindow,
    changed: () => showMenu(),
    chosen: tellPages,
  });
  showMenu = () =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        lock?.lockedMenu() ??
          menuTemplate(text, messageText(appLanguage()), {
            open(app) {
              if (app === 'about' && (isLocked() || hasQuestion())) return;
              showWindow();
              if (app !== 'about') return appWindow?.openApp(app);
              if (isChoosing || isLocked() || !settings) return;
              searchBox?.pages.close();
              settings.open('/settings/about');
            },
            withDesk(run) {
              showWindow();
              if (appWindow) void run(appWindow.desk());
            },
            reminds: {
              get: () => notes.reminds,
              set: (on) => {
                notes.reminds = on;
              },
            },
            hasLumen: pages?.has('chat') === true,
            hasPages: pages !== null,
            isChoosing,
            openInLumen: null,
            search: searchBox?.isOn()
              ? (byKeys) => {
                  showWindow();
                  appWindow?.openSearch(byKeys);
                }
              : null,
            back: () => appWindow?.back(),
            forward: () => appWindow?.forward(),
            reload: () => appWindow?.reload(),
            updates: updates?.items() ?? [],
            computer: computer?.items(appLanguage()),
            lock: offline.items(isChoosing, lock?.items()),
          })
      )
    );
  notes.onReminds = showMenu;
  onLanguage(showMenu);
  showMenu();
  void whenOpen().then(() => clock?.refresh());
  // Only the planner knows whether the reminder is on.
  void whenOpen()
    .then(() => thisMac.situation())
    .then((situation) => {
      rules.reportStart?.(situation.is === 'ready');
      showMenu();
    });

  if (launchUrl) handleProtocolUrl(launchUrl);
  else showWindow();

  const showUpdates = () => {
    showMenu();
    tellPages();
  };
  updates = startUpdates({
    // Canary's build puts its own updater in place of this import.
    privateUpdates,
    ...{ isPlain, refused, blocked: updateBlocked, changed: showUpdates },
    window: () => appWindow,
    engine: () => lumen?.session ?? null,
    openSettings() {
      if (isLocked() || hasQuestion()) return;
      showWindow();
      if (isChoosing || !settings) return;
      searchBox?.pages.close();
      settings.open('/settings/updates');
    },
  });
  showUpdates();
}

const name = dataName(app.isPackaged, isPlain);
app.setName(name);
// A test run brings its own folder.
if (!app.commandLine.hasSwitch('user-data-dir'))
  app.setPath('userData', join(app.getPath('appData'), name));
app.userAgentFallback = browserName(app.userAgentFallback);
app.enableSandbox();
registerOwnScheme();
neverListenForDevices(app.commandLine);
guardSessions(app);
const offline = startOffline(() => ({
  ...{ appWindow, lumen, notices, showMenu, tellPages },
}));

if (app.requestSingleInstanceLock()) {
  // Electron's default TERM handler is single-use. Keep ours installed
  // even when an update backs off or the person is answering a question.
  if (CHANNEL === 'canary' && process.platform === 'darwin') {
    process.on('SIGTERM', () => {
      if (updateBlocked()) return;
      if (appWindow) void appWindow.quitForUpdate?.(() => !updateBlocked());
      else if (app.isReady() && !lumen?.session) app.quit();
    });
  }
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
  app
    .whenReady()
    .then(async () =>
      (await returnsToLastBuild(isPlain)) ? app.quit() : begin()
    )
    .catch((error: unknown) => {
      console.error('[app] Startup failed', error);
      app.exit(1);
    });
} else {
  app.quit();
}
