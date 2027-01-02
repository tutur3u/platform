import { activity } from './update-activity.ts';
import { app } from 'electron';
import { isOnlyPlaced } from '../shared/apps/list.ts';
import { type BarItem, isBarApp } from './app-bar.ts';
import { placeOf } from './app-place.ts';
import type { AppWindow } from './app-window.ts';
import { appsWindow } from './apps/window.ts';
import { START_URL } from './config.ts';
import { hasQuestion, isLocked, whenOpen } from './lock/state.ts';
import { isOn, isQuiet } from './offline/gate.ts';
import { offlineInWindow, PagesClosing } from './offline/window.ts';
import { askToClose, CLOSE_LIMIT_MS } from './questions.ts';
import { watchSignIn } from './sign-in-cookie.ts';
import type { SignInNews } from './sign-in-watch.ts';
import { onColours, ownColour } from './theme/theme.ts';
import { decideNavigation } from './url-policy.ts';
import type { windowContext } from './window.ts';
import { endsQuietly, goesOn } from './closing.ts';
import { stays } from './updates/stays.ts';

export class WindowState {
  /** Null until the sign-in cookie has been read. */
  signedIn: boolean | null = null;
  /** Somebody signs in or out now. Until it has settled, nobody is known. */
  isChanging = false;
  early: BarItem | null = null;
  initialUrl: string | undefined;
  /** What was typed in the app's own screens is saved, or may be lost. */
  ownSaved = false;
  asking = false;
  closing: NodeJS.Timeout | null = null;
  quitting = false;
  /** Offline mode comes on, and the pages of the website close for it. */
  readonly offline = new PagesClosing();
  /** Puts the new version in place once the window has closed. */
  installer: (() => void) | null = null;

  constructor(initialUrl?: string) {
    this.initialUrl = initialUrl;
  }

  /** Somebody keeps a page, so nothing closes, quits or installs any more. */
  stays(): void {
    if (this.closing) clearTimeout(this.closing);
    this.closing = null;
    this.quitting = false;
    this.installer = null;
    this.ownSaved = false;
    this.offline.end(false);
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
    place,
    comeBack,
    way,
    choosePlace,
    placed,
  } = context;
  const { text, use, firstStart, home, lumen, pages: ownPages } = options;
  /** Counts the news of the sign-in. A look that took longer is too late. */
  let turn = 0;
  const stopSignIn = watchSignIn({
    onChanging() {
      turn += 1;
      state.isChanging = true;
      apps.identityUnknown();
      bar.signInChanging();
    },
    onSettled(next, previous) {
      if (window.isDestroyed()) return;
      turn += 1;
      const mine = turn;
      const isFirst = state.signedIn === null;
      const { thisMac } = options;
      if (!isFirst || next === null || place.isEasy(thisMac))
        return settle(next, isFirst ? undefined : previous);
      // Which page comes first depends on whether something is on this Mac.
      void whenOpen()
        .then(() => place.look(thisMac))
        .then(() => {
          if (mine === turn && !window.isDestroyed()) settle(next, undefined);
        });
    },
  });
  const settle = (
    ...[next, previous]: Parameters<SignInNews['onSettled']>
  ): void => {
    // Before the pages of this person load ahead by these counts.
    if (next !== undefined) use.belongsTo(next?.person ?? null);
    const isFirst = state.signedIn === null;
    // On the first page nothing is chosen yet, so the sign-in is the choice.
    const isStart = desk.isFirst && (!context.atDesk || context.leaving);
    if (state.signedIn === false && next !== null) {
      if (isStart && next) place.choose('account');
      else if (isStart) place.forNow('account');
      else place.afterSignIn(options.thisMac, next !== undefined);
    }
    // A sign-in that can't be read is still somebody's.
    state.signedIn = next !== null;
    state.isChanging = false;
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
    if (!isFirst) {
      desk.show(desk.screen);
      // A page that asked while nobody was known got no answer.
      ownPages?.changed();
      return comeBack();
    }
    if (state.signedIn) {
      if (isHere() && (!state.initialUrl || isOn())) {
        desk.show('home');
        toDesk();
        // It says that this link needs a connection.
        const link = state.initialUrl;
        if (link) openWeb(link, placeOf(link)?.app);
      } else {
        apps.start(state.initialUrl ?? START_URL);
        if (next && !state.initialUrl && home?.isOn()) toOwnHome(true);
      }
      // The screens stay away, but the Apps page has to know what is here.
      void whenOpen()
        .then(() => desk.look())
        .then(() => ownPages?.changed())
        .then(() => over.askAgain());
    } else if (state.initialUrl) askToSignIn(state.initialUrl);
    else openSignedOut('platform');
    if (state.early && state.early !== 'settings' && state.early !== marked())
      openApp(state.early);
  };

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
  goesOn();
  let finish = () => {};
  // First of all, because a fault in any of the listeners skips the rest, and
  // the app would go on without a window.
  window.prependListener('closed', () => {
    const { installer, quitting } = state;
    if (!installer && !quitting) return;
    endsQuietly();
    let isFinished = false;
    finish = () => {
      if (isFinished) return;
      isFinished = true;
      // It quits and opens the new version. A quit of our own could overtake it.
      if (installer) installer();
      // Closing the pages held the quit back; go on with it.
      else app.quit();
    };
    setImmediate(finish);
  });
  window.on('closed', () => {
    apps.stop();
    stopSignIn();
    state.offline.end(true);
    app.removeListener('before-quit', onQuit);
    stopColours();
    stopSearchKey();
    bar.close();
    desk.close();
    if (state.closing) clearTimeout(state.closing);
    finish();
  });

  /** Whoever presses Restart in Settings has it open, so it only saves. */
  const canQuitForUpdate = (isAsked = false) => {
    if (window.isDestroyed()) return false;
    if (hasQuestion() || isLocked()) return stays.because('question');
    if (over.isOpen && !isAsked) return stays.because('open');
    if (pages.size > 0 || lumen) return stays.because('page');
    return (
      !ownPages ||
      ['open', 'closed'].includes(ownPages.state) ||
      stays.because('starting')
    );
  };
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
    ...offlineInWindow(context),
    place() {
      if (state.signedIn === null || state.isChanging) return null;
      // Offline mode is no other choice: the lists of a person are here, too.
      if (state.signedIn && isOn()) return place.now ?? 'mac';
      return isHere() ? 'mac' : 'account';
    },
    choosePlace(to) {
      if (!state.signedIn || state.isChanging) return;
      const go = () => {
        place.choose(to);
        showBar();
      };
      if (to === 'account') placed.leave(go);
      else placed.saveFirst(go);
    },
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
    async isDone() {
      if (!(await over.isDone()) || !(await desk.save(true))) return false;
      return !ownPages || ownPages.save(true);
    },
    async quitForUpdate(arm, install, isAsked = false) {
      // Web pages can ask about unsaved text. Never start that sequence
      // without a person, or interrupt a question already on screen.
      const untouched = activity.checkpoint(isAsked);
      const quiet = () =>
        untouched()
          ? canQuitForUpdate(isAsked)
          : stays.because(isAsked ? 'typing' : 'used');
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
        // This can wait for the engine, and text can come without a key
        // meanwhile. So the pages save after it, right before the end.
        if ((await options.mayClose?.(true)) === false || !quiet()) return;
        const isSaved =
          ((await over.isDone()) && (await desk.save(!!arm))) ||
          stays.because('unsaved');
        if (!isSaved || !quiet()) return;
        if (ownPages && !(await ownPages.save(!!arm)))
          return void stays.because('unsaved');
        if (!quiet()) return;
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
      // The way back after a sign-in would take this page away again.
      if (placeOf(url)) way.ends();
      leaveCover();
      if (state.signedIn === null) state.initialUrl = url;
      // Someone who is signing in may be on the way back from the browser.
      else if (isQuiet()) openWeb(url, placeOf(url)?.app);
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
        isPlaced: placed.is,
        chooseHere(then) {
          if (isHere()) {
            choosePlace('mac');
            return then();
          }
          placed.saveFirst(() => {
            choosePlace('mac');
            showBar();
            const { places } = options;
            if (places?.turned) places.turned(then);
            else then();
          });
        },
        marked,
        openApp,
        openWeb,
        openPage: (path: string) =>
          toOwnPage(path.replace(/^\/lumen(?=\/|$)/, '/chat')),
      },
      // Only the private document route and engine still use /chat.
      hasPage: (app) =>
        app !== 'chat' &&
        !isOnlyPlaced(app) &&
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
    ...{ coverChanged, lumenInFront, sidebar: bar },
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
        if (isAtOwnHome() && isHere()) {
          if (active() && !atStart()) goOnline();
          return;
        }
        leaveCover();
        // The page may have chosen the account, over the screens of this Mac.
        if (state.signedIn && context.atDesk && !context.leaving)
          choosePlace('mac');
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
