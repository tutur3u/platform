import { activity } from './update-activity.ts';
import { app } from 'electron';
import { type BarItem, isBarApp } from './app-bar.ts';
import { placeOf } from './app-place.ts';
import type { AppWindow } from './app-window.ts';
import { appsWindow } from './apps/window.ts';
import { START_URL } from './config.ts';
import { hasQuestion, isLocked, whenOpen } from './lock/state.ts';
import { askToClose, CLOSE_LIMIT_MS } from './questions.ts';
import { watchSignIn } from './sign-in-cookie.ts';
import { onColours, ownColour } from './theme/theme.ts';
import { decideNavigation } from './url-policy.ts';
import type { windowContext } from './window.ts';

export class WindowState {
  /** Null until the sign-in cookie has been read. */
  signedIn: boolean | null = null;
  early: BarItem | null = null;
  initialUrl: string | undefined;
  /** What was typed in the app's own screens is saved, or may be lost. */
  ownSaved = false;
  asking = false;
  closing: NodeJS.Timeout | null = null;
  quitting = false;
  /** Puts the new version in place once the window has closed. */
  installer: (() => void) | null = null;

  constructor(initialUrl?: string) {
    this.initialUrl = initialUrl;
  }
}

export function attachWindow(
  context: ReturnType<typeof windowContext>
): AppWindow {
  const {
    options,
    state,
    window,
    curtain,
    over,
    covers,
    apps,
    bar,
    desk,
    pages,
    turns,
    isAtOwnHome,
    toDesk,
    toOwnHome,
    openSignedOut,
    marked,
    openApp,
    layOut,
    focus,
    showBar,
    closePages,
    stopSearchKey,
    placeBar,
    localLink,
    leaveCover,
    toWeb,
    active,
    apply,
    openWeb,
    isHere,
    toOwnPage,
    startSignIn,
    coverChanged,
    lumenInFront,
    uncover,
    openSearch,
    isCovered,
    atStart,
    goOnline,
    pageOf,
    isWanted,
  } = context;
  const { text, use, firstStart, home, lumen, pages: ownPages } = options;
  const stopSignIn = watchSignIn({
    onChanging() {
      apps.identityUnknown();
      bar.signInChanging();
    },
    onSettled(next, previous) {
      if (window.isDestroyed()) return;
      // Before the pages of this person load ahead by these counts.
      if (next !== undefined) use.belongsTo(next?.person ?? null);
      const isFirst = state.signedIn === null;
      // A sign-in that can't be read is still somebody's.
      state.signedIn = next !== null;
      over.askAgain();
      bar.signInSettled(next);
      if (next && !firstStart.isDone) firstStart.done();
      if (next === null && previous) {
        over.close();
        if (isAtOwnHome()) covers.front = null;
        apps.clear();
        toDesk();
      }
      apps.identitySettled(next, previous);
      // Someone who just signed in needs no page that asks for it.
      if (!isFirst) return desk.show(desk.screen);
      if (state.signedIn) {
        apps.start(state.initialUrl ?? START_URL);
        if (next && !state.initialUrl && home?.isOn()) toOwnHome(true);
        // The screens stay away, but the Apps page has to know what is here.
        void whenOpen()
          .then(() => desk.look())
          .then(() => ownPages?.changed())
          .then(() => over.askAgain());
      } else if (state.initialUrl) askToSignIn(state.initialUrl);
      else openSignedOut('platform');
      if (state.early && state.early !== 'settings' && state.early !== marked())
        openApp(state.early);
    },
  });

  /** A link from elsewhere: the person decides whether to sign in for it. */
  const askToSignIn = (url: string) => {
    const app = placeOf(url)?.app;
    const name = isBarApp(app) ? app : null;
    desk.askToSignIn(name, name ? text[name] : '', url);
    toDesk();
  };

  /** They ask before the web pages do, and stop only with the window. */
  const saveOwn = async () => {
    over.close();
    state.asking = true;
    let mayClose = false;
    try {
      const saved = (await desk.save()) || (await askToClose(window, text));
      mayClose =
        saved &&
        (await covers.mayClose()) &&
        ((await options.mayClose?.(
          false,
          // The installer closes the window as well, and ends the app right after.
          state.quitting || state.installer !== null
        )) ??
          true);
    } catch {
      // Nobody knows what would be lost. It stays, and the next try asks again.
    }
    state.ownSaved = mayClose;
    state.asking = false;
    if (window.isDestroyed()) return;
    if (state.ownSaved) return window.close();
    state.quitting = false;
    state.installer = null;
    void desk.stayed();
  };

  window.on('resize', layOut);
  window.on('focus', focus);
  curtain.opened = focus;
  const stopColours = onColours(() => {
    desk.setColour(ownColour());
    covers.setColour(ownColour());
    layOut();
    showBar();
  });
  window.on('close', (event) => {
    if (!state.ownSaved) {
      event.preventDefault();
      if (!state.asking) void saveOwn();
      return;
    }
    if (pages.size === 0) return;
    // Each page may still ask to keep unsaved text.
    event.preventDefault();
    if (state.closing) return;
    state.closing = setTimeout(closePages, CLOSE_LIMIT_MS);
    for (const page of [...pages]) page.closeIfSaved();
  });
  const onQuit = (event?: { defaultPrevented: boolean }) => {
    if (!event?.defaultPrevented) state.quitting = true;
  };
  app.on('before-quit', onQuit);
  window.on('closed', () => {
    apps.stop();
    stopSignIn();
    app.removeListener('before-quit', onQuit);
    stopColours();
    stopSearchKey();
    bar.close();
    desk.close();
    if (state.closing) clearTimeout(state.closing);
    // It quits and opens the new version. A quit of our own could overtake it.
    if (state.installer) state.installer();
    // Closing the pages held the quit back; go on with it.
    else if (state.quitting) app.quit();
  });

  const canQuitForUpdate = () =>
    !window.isDestroyed() &&
    !hasQuestion() &&
    !over.isOpen &&
    !isLocked() &&
    pages.size === 0 &&
    !lumen &&
    (!ownPages || ['open', 'closed'].includes(ownPages.state));
  placeBar();
  layOut();
  return {
    canQuitForUpdate,
    window,
    notices: {
      add: (view) => over.addNotice(view),
      remove: (view) => curtain.stage.removeChildView(view),
      leave: focus,
    },
    acceptsQuestions: () =>
      !state.asking && !state.ownSaved && !state.closing && !state.quitting,
    recentLumen: () =>
      state.signedIn === true &&
      !!ownPages?.has('chat') &&
      use.recentLumen(apps.workspace),
    closeForUpdate(install) {
      if (
        state.asking ||
        state.quitting ||
        state.ownSaved ||
        state.closing ||
        hasQuestion() ||
        isLocked() ||
        window.isDestroyed()
      )
        return false;
      state.installer = install;
      window.close();
      return true;
    },
    async quitForUpdate(arm, install) {
      // Web pages can ask about unsaved text. Never start that sequence
      // without a person, or interrupt a question already on screen.
      const untouched = activity.checkpoint();
      const quiet = () => untouched() && canQuitForUpdate();
      if (
        state.asking ||
        state.quitting ||
        state.ownSaved ||
        state.closing ||
        !quiet()
      )
        return;
      state.asking = true;
      try {
        if (!(await desk.save(!!arm)) || !quiet()) return;
        if (ownPages && !(await ownPages.save(!!arm))) return;
        if (!quiet()) return;
        if ((await options.mayClose?.(true)) === false || !quiet()) return;
        if (arm && !arm()) return;
        state.ownSaved = true;
        state.installer = install ?? null;
        state.quitting = !install;
        window.close();
      } catch {
        state.ownSaved = false;
        state.installer = null;
      } finally {
        state.asking = false;
        if (!state.ownSaved) state.quitting = false;
      }
    },
    open(url) {
      const target = localLink(url);
      if (target) return openApp(target);
      leaveCover();
      if (state.signedIn === null) state.initialUrl = url;
      // Someone who is signing in may be on the way back from the browser.
      else if (!state.signedIn && context.atDesk) askToSignIn(url);
      else if (context.atDesk) toWeb(url);
      else {
        const page = active();
        if (page && apply(page, decideNavigation(url))) apps.open(url);
      }
    },
    openApp,
    openAt: (address, isExact) =>
      openWeb(address, placeOf(address)?.app, isExact),
    apps: appsWindow({
      ...{
        desk,
        isHere,
        marked,
        openApp,
        openWeb,
        openPage: (path: string) =>
          toOwnPage(path.replace(/^\/lumen(?=\/|$)/, '/chat')),
      },
      // Only the private document route and engine still use /chat.
      hasPage: (app) =>
        app !== 'chat' &&
        ownPages?.has(app === 'lumen' ? 'chat' : app) === true,
      isSignedIn: () => state.signedIn,
      workspace: () => apps.workspace,
      signIn: startSignIn,
    }),
    planner: desk,
    desk() {
      if (state.signedIn !== null) {
        leaveCover();
        toDesk();
      }
      return desk;
    },
    ...{ coverChanged, lumenInFront },
    drawBar() {
      // Its switch in Labs was turned off, so today's Home comes back.
      if (isAtOwnHome() && !home?.isOn()) uncover();
      bar.draw();
    },
    settingsChanged() {
      over.changed();
      // Two settings on top of each other would be one too many.
      if (over.isSettings) lumen?.leaveSettings();
      showBar();
    },
    openSearch(byKeys) {
      if (!byKeys || !lumenInFront()) openSearch();
    },
    reload() {
      if (isCovered()) return;
      if (context.atDesk) void desk.refresh();
      else active()?.refresh();
    },
    back() {
      if (over.isOpen) return over.back();
      if (covers.front) {
        if (covers.front === ownPages && ownPages?.back()) return;
        leaveCover();
        return showBar();
      }
      const page = active();
      if (!context.atDesk) {
        if (!page?.back() && !apps.back() && desk.isFirst)
          openSignedOut('platform');
      } else if (page && !atStart()) goOnline();
    },
    forward: () => context.atDesk || isCovered() || active()?.forward(),
    isWanted(contents) {
      const page = pageOf(contents);
      return page !== undefined && isWanted(page);
    },
    async inFront(contents) {
      const page = pageOf(contents);
      if (!page || !isWanted(page)) return false;
      if (!context.atDesk && page === context.front && page === active())
        return true;
      return turns.wait(page);
    },
  };
}
