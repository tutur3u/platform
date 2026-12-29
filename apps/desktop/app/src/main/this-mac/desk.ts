import { existsSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import {
  app,
  clipboard,
  dialog,
  shell,
  View,
  type WebContentsView,
} from 'electron';
import { localLayout } from '../home/layout.ts';
import { exportBox, importBox } from './copy-dialogs.ts';
import type { AppId } from '../../shared/apps/list.ts';
import { whileOpen } from '../lock/state.ts';
import { whileHere } from '../still-here.ts';
import { Boxes } from './boxes.ts';
import { createCalls, type Screen } from './calls.ts';
import type { Action, DeskOptions, Shown } from './desk-options.ts';
import { saveExport } from './export.ts';
import {
  exportedAs,
  type ForOthers,
  readChosen,
  textForOthers,
} from './for-others.ts';
import { holdsAny } from './held.ts';
import { hitOf, OneHit } from './hit.ts';
import { BadFile, type Choices, type Counts, type Incoming } from './import.ts';
import { type MessageText, messageText } from './message-text.ts';
import {
  copies,
  importCheck,
  importFull,
  message,
  planners,
  type Said,
  signInPage,
} from './messages.ts';
import type { Earlier } from './place.ts';
import { NotAllDeleted, type OtherPlace } from './places.ts';
import { situationPage } from './situation-page.ts';
import { MOST, StoreFull } from './store.ts';
import type { Situation } from './this-mac.ts';
import {
  createMessageView,
  createPageView,
  drawn,
  type MessagePage,
  type OwnPage,
} from './view.ts';
import { welcomeScreen } from './welcome.ts';

/** Home, Tasks and Calendar of this Mac, with the messages in their place. */
export class Desk {
  readonly view = new View();
  readonly #options: DeskOptions;
  readonly #t: MessageText;
  readonly #boxes: Boxes;
  readonly #page: OwnPage;
  #message: MessagePage | null = null;
  #screen: Screen = 'home';
  #navigation = 0;
  /** A page the person asked for. It comes before anything else. */
  #asked: Shown | null = null;
  /** What the search found and the page has not opened yet. */
  readonly #hit = new OneHit();
  /** What the message view shows now. */
  #shown: Shown | null = null;
  #front: WebContentsView;
  /** The server app that needs a sign-in, for the mark in the bar. */
  #wanted: string | null = null;
  /** Where a link leads that came before the person could choose. */
  #address: string | undefined;
  /** Nothing has begun on this Mac. Null until the app has looked. */
  #isEmpty: boolean | null = null;
  /** Nobody has seen a page yet that another one could cover. */
  #isNew = true;
  /** An export got no place, because the app had begun to close. */
  #gotNoPlace: Promise<boolean> = Promise.resolve(false);
  #busy = false;
  #closed = false;

  constructor(options: DeskOptions) {
    this.#options = options;
    this.#t = messageText(options.language);
    this.#boxes = new Boxes(options.window, this.#t);
    const { mac, notes, isSignedIn } = options;
    const layout = localLayout(app.getPath('userData'), mac.layoutKeys);
    const call = createCalls(mac, {
      layout: async (name, value, current) => {
        if (this.#screen !== 'home') return { ok: false, why: 'failed' };
        // A local navigation can hide this page while the same document saves.
        return layout(name, value, () => current() && !this.#closed);
      },
      state: () => ({
        signedIn: isSignedIn(),
        screen: this.#screen,
        note: notes.current(isSignedIn()),
        ...this.#hit.take(),
      }),
      show: (screen) => {
        this.#navigation++;
        this.#screen = screen;
        this.#hit.take();
        options.changed();
      },
      signIn: () => this.signIn(),
      restart: () => this.#restart(),
      copyText: (text) => clipboard.writeText(text),
      closeNote: () => {
        notes.close(isSignedIn());
        this.#page.changed();
      },
    });
    const { language, colour, side } = options;
    this.#page = createPageView(language, colour, call, side);
    this.#front = this.#page.view;
    this.view.addChildView(this.#front);
  }

  get screen(): Screen {
    return this.#screen;
  }
  /** Tasks or events are on this Mac, or may be: nobody could look yet. */
  get hasOwn(): boolean {
    return this.#isEmpty !== true;
  }
  /** The same for one app: with only notes here, Tasks has nothing to show. */
  holds(app: AppId): boolean {
    // Another page may have written since this one last looked.
    const { store } = this.#options.mac;
    if (!store) return this.hasOwn;
    try {
      return holdsAny(store, app);
    } catch {
      // A damaged file may hold some. The rest of the Apps page still opens.
      return this.hasOwn;
    }
  }
  /** Nobody has chosen how to start, so the first page is all there is. */
  get isFirst(): boolean {
    const { firstStart, isSignedIn, mac } = this.#options;
    if (isSignedIn() || firstStart.isDone) return false;
    return !firstStart.hasPlanner || (this.#isEmpty ?? !existsSync(mac.root));
  }
  /** A page asks for a sign-in, so it isn't about anything on this Mac. */
  get asks(): boolean {
    return this.#wanted !== null;
  }
  /** What the bar marks: the server app of that page, or the screen. */
  get item(): string {
    return (
      this.#wanted ?? (this.#screen === 'home' ? 'platform' : this.#screen)
    );
  }
  setBounds(bounds: Electron.Rectangle): void {
    this.view.setBounds(bounds);
    const { width, height } = bounds;
    for (const child of this.view.children)
      child.setBounds({ x: 0, y: 0, width, height });
  }

  /** Resolves once it can come to the front without a flash. */
  drawn(): Promise<void> {
    return drawn(this.#front);
  }
  setColour(colour: string): void {
    this.#page.view.setBackgroundColor(colour);
    this.#message?.view.setBackgroundColor(colour);
  }
  focus(): void {
    if (!this.#front.webContents?.isDestroyed())
      this.#front.webContents?.focus();
  }
  close(): void {
    this.#closed = true;
    for (const view of [this.#page.view, this.#message?.view])
      if (view?.webContents && !view.webContents.isDestroyed())
        view.webContents.close();
  }

  /** Whether the person sees these screens, said again after each change. */
  setInFront(is: boolean): void {
    const isPage = is && this.#front === this.#page.view;
    this.#page.inFront(isPage ? this.#screen : null);
  }

  /** The bar or the menu asks for a screen. */
  show(screen: Screen, entry?: string): void {
    const turn = ++this.#navigation;
    const save = this.#page.layoutSave();
    if (save && this.#screen === 'home' && screen !== 'home') {
      void save.then((saved) => {
        if (this.#closed || this.#navigation !== turn) return;
        if (saved) this.show(screen, entry);
        else this.#options.changed();
      });
      return;
    }
    this.#hit.keep(hitOf(this.#options.mac.store, screen, entry));
    this.#screen = screen;
    this.#asked = null;
    this.#wanted = null;
    this.#address = undefined;
    void this.refresh();
  }

  /** Finds out whether something is here, and shows nothing. */
  async look(): Promise<Situation> {
    const { mac } = this.#options;
    const situation = await mac.situation();
    const holds = mac.store !== null || mac.others().length > 0;
    this.#isEmpty = situation.is === 'ready' && !holds;
    return situation;
  }

  /** The person signed in or out, or the planner is another one. */
  async refresh(): Promise<void> {
    const { mac, firstStart, isSignedIn, changed } = this.#options;
    changed();
    // At once; whether the planner can open takes a moment to find out.
    const early = !mac.isKnown && !this.#shown;
    const first = early && this.isFirst ? this.#welcome() : null;
    if (first) this.#put(first);
    else if (early && !this.#asked) this.#page.changed();
    const situation = await this.look();
    if (this.#closed) return;
    if (mac.store && !firstStart.isDone) firstStart.done();
    // Without a planner, there is no other page for somebody signed out.
    const isWelcome = !firstStart.hasPlanner && !isSignedIn();
    const shown =
      (this.isFirst ? this.#welcome() : this.#asked) ??
      (isWelcome ? this.#welcome() : this.#forSituation(situation));
    if (first && shown?.body === first.body) this.#shown = shown;
    else this.#put(shown);
    changed();
  }

  /** A page of the app in front, or with null the screens. */
  #put(shown: Shown | null): void {
    this.#shown = shown;
    if (shown) {
      this.#message ??= createMessageView(
        this.#options.language,
        this.#options.colour,
        (button, on) => void this.#clicked(button, on)
      );
      this.#message.show(shown.body);
    } else this.#page.changed();
    this.#raise(shown && this.#message ? this.#message.view : this.#page.view);
    this.#isNew = false;
  }

  ready(): boolean {
    return this.#page.ready();
  }
  async healthy(): Promise<boolean> {
    return (
      (await this.#options.mac.situation()).is === 'ready' &&
      this.ready() &&
      this.#page.responsive()
    );
  }
  save(updating = false): Promise<boolean> {
    return this.#page.save(updating);
  }

  /** Instead of a server app, for someone who is signed out. */
  askToSignIn(appName: string | null, title: string, address?: string): void {
    this.#wanted = appName;
    this.#address = address;
    this.#askForSignIn(title, appName ? this.#t.signInFor[appName] : undefined);
  }

  /** Somebody with something on this Mac reads first that it stays here. */
  signIn(): void {
    const { mac, signIn, hasBegun } = this.#options;
    const entries = mac.store?.used().entries ?? 0;
    if (hasBegun() || (entries === 0 && mac.others().length === 0))
      return signIn();
    this.#wanted = 'user';
    this.#address = undefined;
    this.#askForSignIn('', undefined, true);
  }

  #askForSignIn(title: string, about?: string, mayCancel = false): void {
    const address = this.#address;
    this.#ask({
      body: signInPage(this.#t, title, about, mayCancel),
      actions: {
        'sign-in': () => this.#options.signIn(address),
        cancel: () => this.#back(),
      },
    });
  }

  // The menu. Each of these starts with what is typed being saved.
  async exportCopy(kind: 'jsonl' | ForOthers = 'jsonl'): Promise<void> {
    const t = this.#t;
    if (!(await this.#settled())) return;
    const { mac, notes, window } = this.#options;
    const store = await this.#store();
    if (!store) return this.#noStore(t.exportNothing);
    const box = exportBox(kind, t);
    const none = { canceled: true, filePath: '' };
    const asked = whileOpen(
      () => whileHere(window, () => dialog.showSaveDialog(window, box), null),
      none
    );
    // Nobody is told while the app closes, only if it stays after all.
    this.#gotNoPlace = asked.then(
      (answer) => answer === null,
      () => false
    );
    const filePath = (await asked)?.filePath;
    if (!filePath) return;
    const isWhole = kind === 'jsonl';
    let fits = false;
    const check = (file: string) => void (fits = mac.canImport(file));
    try {
      const text =
        kind === 'jsonl' ? mac.exportText() : textForOthers(store, kind);
      // Only reading it as an import does shows that it can come back.
      saveExport(filePath, text, isWhole ? check : undefined);
    } catch (error) {
      const isBad = error instanceof BadFile;
      const why = isBad ? t.exportBadText : t.exportFailedText;
      return this.#boxes.tell(t.exportFailed, why, 'error');
    }
    // The reminder goes on until there is one that can come back.
    if (fits) notes.exported();
    this.#page.changed();
    const said = [exportedAs(t, kind, filePath)];
    if (isWhole && !fits) said.push(t.exportLarge);
    await this.#boxes.tell(fits ? t.exported : t.exportedOnly, said.join(' '));
  }

  /** The app was about to close, and the person chose to stay. */
  async stayed(): Promise<void> {
    const gotNoPlace = this.#gotNoPlace;
    this.#gotNoPlace = Promise.resolve(false);
    if (!(await gotNoPlace)) return;
    const { exportFailed, exportLeftText } = this.#t;
    // The window may be gone before the box is.
    await this.#boxes.tell(exportFailed, exportLeftText).catch(() => {});
  }

  async importCopy(): Promise<void> {
    if (!(await this.#kept()) || (await this.#isClosed())) return;
    const { is } = await this.#options.mac.situation();
    const { window } = this.#options;
    const box = importBox();
    const none = { canceled: true, filePaths: [] };
    const { filePaths } = await whileOpen(
      () => whileHere(window, () => dialog.showOpenDialog(window, box), none),
      none
    );
    const [path] = filePaths;
    if (!path) return;
    try {
      // Beside a planner that can't open, the copy gets one of its own.
      this.#askAboutImport(basename(path), readChosen(path), is !== 'ready');
    } catch (error) {
      await this.#notImported(error);
    }
  }

  async openAnother(): Promise<void> {
    const t = this.#t;
    if (!(await this.#kept()) || (await this.#isClosed())) return;
    const { mac } = this.#options;
    const open = mac.current();
    const others = mac.planners().filter(({ id }) => id !== open?.id);
    this.#ask({
      body: message(
        'book',
        t.anotherTitle,
        others.length > 0 ? t.another : [t.anotherNone],
        planners(others, this.#said(), '', open ?? undefined),
        [others.length > 0 ? ['cancel', t.cancel] : ['cancel', t.close, 'main']]
      ),
      actions: { ...this.#opening(others), cancel: () => this.#back() },
    });
  }

  async goBack(): Promise<void> {
    if (!(await this.#kept()) || (await this.#isClosed())) return;
    this.#askWhichCopy(await this.#options.mac.earlier());
  }

  async emptyTrash(): Promise<void> {
    const t = this.#t;
    if (!(await this.#settled())) return;
    const store = await this.#store();
    if (!store) return this.#noStore(t.trashNothing);
    if (!(await this.#boxes.sure(t.trashTitle, t.trashText, t.delete))) return;
    await this.#try(() => store.emptyTrash());
    this.#page.changed();
  }

  async deleteAll(): Promise<void> {
    const t = this.#t;
    if (!(await this.#kept()) || (await this.#isClosed())) return;
    if (!(await this.#boxes.sure(t.deleteTitle, t.deleteText, t.delete)))
      return;
    const all = [t.deleteAgain, t.deleteAgainText, t.deleteAll] as const;
    if (!(await this.#boxes.sure(...all))) return;
    await this.#try(() => this.#toOther(() => this.#options.mac.deleteAll()));
  }

  /**
   * To another planner, or this one as it was. What is typed is saved in this
   * one first, or it stays. Then every page goes, with whatever is open there,
   * so none of it is written into the next one. False: nothing was changed.
   */
  async #toOther(change: () => Promise<unknown>): Promise<boolean> {
    if (!(await this.#kept())) return false;
    const run = () => {
      this.#page.inFront(null);
      const done = change();
      this.#page.again(done);
      return done;
    };
    const { pages } = this.#options;
    try {
      await (pages ? pages.renew(run) : run());
    } finally {
      this.show('home');
    }
    return true;
  }

  #said(): Said {
    const { language } = this.#options;
    return { t: this.#t, language, now: new Date() };
  }

  #raise(view: WebContentsView): void {
    if (view === this.#front) return;
    const before = this.#front;
    const hadFocus = before.webContents?.isFocused();
    this.#front = view;
    // Behind the other one until it has drawn, so that nothing flashes.
    this.view.addChildView(view, 0);
    const { width, height } = this.view.getBounds();
    view.setBounds({ x: 0, y: 0, width, height });
    view.setVisible(true);
    const cover = () => {
      if (this.#front !== view || this.#closed) return;
      this.view.addChildView(view);
      before.setVisible(false);
    };
    if (this.#isNew) cover();
    else void drawn(view).then(cover);
    if (hadFocus) this.focus();
  }

  #ask(shown: Shown): void {
    this.#asked = shown;
    void this.refresh();
  }
  #back(): void {
    this.#asked = null;
    this.#wanted = null;
    void this.refresh();
  }

  async #clicked(button: string, on: readonly string[]): Promise<void> {
    const [, name = '', index = '0'] =
      /^([a-z-]+)(?::(\d+))?$/.exec(button) ?? [];
    const actions = this.#shown?.actions ?? {};
    // A double click must not start anything twice.
    if (this.#busy || !Object.hasOwn(actions, name)) return;
    this.#busy = true;
    try {
      await actions[name]?.(Number(index), on);
    } catch (error) {
      await this.#failed(error);
    } finally {
      this.#busy = false;
    }
  }

  #welcome(): Shown {
    return welcomeScreen(
      this.#t,
      this.#options,
      () => this.#address,
      () => this.show('home')
    );
  }

  /** The page that takes the place of the screens, or null if they can work. */
  #forSituation(found: Situation): Shown | null {
    if (found.is === 'ready') return null;
    const t = this.#t;
    const body = situationPage(found, this.#said());
    const restart = { restart: () => this.#restart() };
    if (found.is === 'closed') return { body, actions: restart };
    const actions = {
      ...restart,
      ...this.#opening(found.others),
      new: () => this.#toOther(() => this.#options.mac.startNew()),
      import: () => this.importCopy(),
      // The page stays while the files come back; then the app looks again.
      'time-machine': () =>
        this.#help(t.timeMachineTitle, t.timeMachineText, true),
      'old-key': () => this.#help(t.oldKeyTitle, t.oldKeyText),
    };
    if (found.is !== 'damaged') return { body, actions };
    const { earlier } = found;
    const [newest] = earlier;
    if (!newest) return { body, actions };
    return {
      body,
      actions: {
        ...actions,
        copy: () => this.#use(newest),
        older: () => this.#askWhichCopy(earlier),
      },
    };
  }

  #opening(others: OtherPlace[]): Record<string, Action> {
    return {
      open: async (index) => {
        const other = others[index];
        if (!other) return;
        await this.#toOther(() => this.#options.mac.openOther(other.id));
      },
    };
  }

  /** Null: there may be copies, but nobody can see them now. */
  #askWhichCopy(found: Earlier[] | null): void {
    const t = this.#t;
    const earlier = found ?? [];
    const some = earlier.length > 0;
    // A file that can't be opened is kept, but this list doesn't show it.
    const kept = this.#options.mac.store ? t.goBackKept : t.goBackKeptOnly;
    this.#ask({
      body: message(
        'book',
        t.goBackTitle,
        [
          some
            ? `${t.goBackText} ${kept}`
            : found
              ? t.goBackNone
              : t.goBackLocked,
        ],
        copies(earlier, this.#said()),
        [some ? ['cancel', t.cancel] : ['cancel', t.close, 'main']]
      ),
      actions: {
        copy: (index) => {
          const copy = earlier[index];
          return copy && this.#use(copy);
        },
        cancel: () => this.#back(),
      },
    });
  }

  #use = (copy: Earlier) => this.#toOther(() => this.#options.mac.goBack(copy));

  /** `fresh`: it goes into a new planner. */
  #askAboutImport(name: string, file: Incoming, fresh: boolean): void {
    const { mac } = this.#options;
    const all = { copies: true, broughtBack: true };
    const cancel = () => this.#back();
    const full = (needed: Counts | null) =>
      this.#ask({
        body: importFull(here, needed, this.#said()),
        actions: {
          'import-new': () => this.#import(file, all, full, true),
          cancel,
        },
      });
    const here = mac.store?.used().entries ?? 0;
    let counts: Counts;
    try {
      counts = mac.countImport(file, all);
    } catch (error) {
      if (error instanceof StoreFull && mac.store) return full(null);
      throw error;
    }
    if (here + counts.added + counts.copied > MOST.entries) return full(counts);
    this.#ask({
      body: importCheck({ ...file, name }, counts, this.#said(), fresh),
      actions: {
        import: (_index, on) =>
          this.#import(
            file,
            { copies: on.includes('copies'), broughtBack: on.includes('back') },
            full,
            fresh
          ),
        cancel,
      },
    });
  }

  async #import(
    file: Incoming,
    choices: Choices,
    full: (counts: null) => void,
    fresh: boolean
  ): Promise<void> {
    const { mac, notes } = this.#options;
    try {
      if (!fresh) notes.imported(await mac.import(file, choices));
      else {
        const bring = async () =>
          notes.imported(await mac.importNew(file, choices));
        // Something could not be saved, so the question stays as it is.
        if (!(await this.#toOther(bring))) return;
      }
    } catch (error) {
      if (error instanceof StoreFull && mac.store && !fresh) return full(null);
      await this.#notImported(error);
    }
    // After a failure, this is the planner or the page from before.
    this.show('home');
  }

  async #notImported(error: unknown): Promise<void> {
    const { importFailed, importBad, importError } = this.#t;
    const why =
      error instanceof BadFile
        ? importBad[error.why]
        : error instanceof StoreFull
          ? importBad['too-large']
          : importError;
    await this.#boxes.tell(importFailed, why, 'error');
  }

  #help(title: string, texts: string[], restarts = false): void {
    const t = this.#t;
    const { root } = this.#options.mac;
    this.#ask({
      body: message('book', title, texts, '', [
        ['files', t.showFiles, 'main'],
        ...(restarts ? [['restart', t.restart] as [string, string]] : []),
        ['cancel', t.close],
      ]),
      actions: {
        restart: () => this.#restart(),
        files: () =>
          existsSync(root)
            ? shell.showItemInFolder(root)
            : shell.openPath(dirname(root)),
        cancel: () => this.#back(),
      },
    });
  }

  /** The app starts again with nothing but its own path. */
  #restart(): void {
    app.relaunch({ args: [] });
    app.quit();
  }

  /** Every page has saved what is typed: the planner's own and the app's. */
  async #saved(): Promise<boolean> {
    const { pages } = this.#options;
    if (!(await this.save())) return false;
    if (!pages) return true;
    // The app may take seconds, and this page can be typed into meanwhile.
    return (await pages.save()) && this.save();
  }

  async #settled(): Promise<boolean> {
    return (await this.#saved()) || this.#boxes.goOnUnsaved();
  }

  /** For a change of planner nothing may be missing, on no page. */
  async #kept(): Promise<boolean> {
    if (await this.#saved()) return true;
    await this.#boxes.stays();
    return false;
  }

  /** In a run that may not open the planner, nothing of it can be changed. */
  async #isClosed(): Promise<boolean> {
    return (await this.#options.mac.situation()).is === 'closed';
  }

  async #try(run: () => unknown): Promise<void> {
    try {
      await run();
    } catch (error) {
      await this.#failed(error);
    }
  }

  async #failed(error: unknown): Promise<void> {
    const t = this.#t;
    await (error instanceof NotAllDeleted
      ? this.#boxes.tell(t.leftTitle, t.leftText)
      : this.#boxes.tell(t.failedTitle, t.failedText, 'error'));
  }

  /** Right after the start the planner is still opening, and not empty. */
  async #store() {
    const { mac } = this.#options;
    await mac.situation();
    return mac.store;
  }

  /** Nothing is written yet, or it can't be opened. That is not the same. */
  async #noStore(nothing: string): Promise<void> {
    const t = this.#t;
    const { is } = await this.#options.mac.situation();
    await (is === 'ready'
      ? this.#boxes.tell(nothing)
      : this.#boxes.tell(t.cannotOpen, t.cannotOpenText));
  }
}
