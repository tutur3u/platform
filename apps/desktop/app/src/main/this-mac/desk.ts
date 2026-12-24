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
import { isoDate } from '../../page/dates.ts';
import { Boxes } from './boxes.ts';
import { createCalls, type Screen } from './calls.ts';
import type { Action, DeskOptions, Shown } from './desk-options.ts';
import { type ExportKind, exportAs, saveExport } from './export.ts';
import {
  BadFile,
  type Choices,
  type Counts,
  type Incoming,
  readExport,
} from './import.ts';
import { type MessageText, messageText } from './message-text.ts';
import {
  copies,
  copyFacts,
  importCheck,
  importFull,
  message,
  planners,
  type Said,
  signInPage,
} from './messages.ts';
import type { Earlier } from './place.ts';
import { NotAllDeleted, type OtherPlace } from './places.ts';
import { MOST, StoreFull } from './store.ts';
import type { Situation } from './this-mac.ts';
import {
  createMessageView,
  createPageView,
  drawn,
  type MessagePage,
  type OwnPage,
} from './view.ts';
import { welcome } from './welcome.ts';

/** Home, Tasks and Calendar of this Mac, with the messages in their place. */
export class Desk {
  readonly view = new View();
  readonly #options: DeskOptions;
  readonly #t: MessageText;
  readonly #boxes: Boxes;
  readonly #page: OwnPage;
  #message: MessagePage | null = null;
  #screen: Screen = 'home';
  /** A page the person asked for. It comes before anything else. */
  #asked: Shown | null = null;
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
  #busy = false;
  #closed = false;

  constructor(options: DeskOptions) {
    this.#options = options;
    this.#t = messageText(options.language);
    this.#boxes = new Boxes(options.window, this.#t);
    const { mac, notes, isSignedIn } = options;
    const call = createCalls(mac, {
      state: () => ({
        signedIn: isSignedIn(),
        screen: this.#screen,
        note: notes.current(isSignedIn()),
      }),
      show: (screen) => {
        this.#screen = screen;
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
    this.#page = createPageView(options.language, options.colour, call);
    this.#front = this.#page.view;
    this.view.addChildView(this.#front);
  }

  get screen(): Screen {
    return this.#screen;
  }
  /** Nobody has chosen how to start, so the first page is all there is. */
  get isFirst(): boolean {
    const { firstStart, isSignedIn, mac } = this.#options;
    if (isSignedIn() || firstStart.isDone) return false;
    return !firstStart.hasPlanner || (this.#isEmpty ?? !existsSync(mac.root));
  }
  /** The server app of the page that asks for a sign-in. */
  get wanted(): string | null {
    return this.#wanted;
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

  /** The bar or the menu asks for a screen. */
  show(screen: Screen): void {
    this.#screen = screen;
    this.#asked = null;
    this.#wanted = null;
    this.#address = undefined;
    void this.refresh();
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
    const situation = await mac.situation();
    if (this.#closed) return;
    const holds = mac.store !== null || mac.others().length > 0;
    this.#isEmpty = situation.is === 'ready' && !holds;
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

  /** Everything typed is in the store. False if that did not work. */
  save(): Promise<boolean> {
    return this.#page.save();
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

  async exportCopy(kind: ExportKind = 'jsonl'): Promise<void> {
    const t = this.#t;
    if (!(await this.#settled())) return;
    const { mac, notes, window } = this.#options;
    const store = await this.#store();
    if (!store) return this.#noStore(t.exportNothing);
    const { filePath } = await dialog.showSaveDialog(window, {
      defaultPath: `Tuturuuu ${isoDate(new Date())}.${kind}`,
      message: t.exportHint,
      filters: [{ name: 'Tuturuuu', extensions: [kind] }],
    });
    if (!filePath) return;
    try {
      const text = kind === 'jsonl' ? mac.exportText() : exportAs[kind](store);
      // Only reading it as an import does shows that it can come back.
      saveExport(filePath, text, kind === 'jsonl' ? readExport : undefined);
    } catch (error) {
      const isBad = error instanceof BadFile;
      const why = isBad ? t.exportBadText : t.exportFailedText;
      return this.#boxes.tell(t.exportFailed, why, 'error');
    }
    const name = basename(filePath);
    if (kind === 'jsonl') notes.exported();
    this.#page.changed();
    await this.#boxes.tell(
      t.exported,
      kind === 'jsonl' ? t.exportedText(name) : t.exportedOther(name)
    );
  }

  async importCopy(): Promise<void> {
    if (!(await this.#settled()) || (await this.#isClosed())) return;
    const { is } = await this.#options.mac.situation();
    const { filePaths } = await dialog.showOpenDialog(this.#options.window, {
      properties: ['openFile'],
      filters: [{ name: 'Tuturuuu', extensions: ['jsonl'] }],
    });
    const [path] = filePaths;
    if (!path) return;
    try {
      // Beside a planner that can't open, the copy gets one of its own.
      this.#askAboutImport(basename(path), readExport(path), is !== 'ready');
    } catch (error) {
      await this.#notImported(error);
    }
  }

  async openAnother(): Promise<void> {
    const t = this.#t;
    if (!(await this.#settled()) || (await this.#isClosed())) return;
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
    if (!(await this.#settled()) || (await this.#isClosed())) return;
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
    if (await this.#isClosed()) return;
    if (!(await this.#boxes.sure(t.deleteTitle, t.deleteText, t.delete)))
      return;
    const all = [t.deleteAgain, t.deleteAgainText, t.deleteAll] as const;
    if (!(await this.#boxes.sure(...all))) return;
    await this.#try(() => this.#options.mac.deleteAll());
    this.show('home');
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
    const { firstStart, openLumen, signIn } = this.#options;
    const planner = firstStart.hasPlanner;
    return {
      body: welcome(this.#t, { planner, lumen: openLumen !== null }),
      actions: {
        'sign-in': () => signIn(this.#address),
        start: () => {
          firstStart.done();
          this.show('home');
        },
        lumen: () => {
          firstStart.done();
          openLumen?.();
        },
      },
    };
  }

  /** The page that takes the place of the screens, or null if they can work. */
  #forSituation(found: Situation): Shown | null {
    if (found.is === 'ready') return null;
    const t = this.#t;
    const restart = { restart: () => this.#restart() };
    if (found.is === 'closed')
      return {
        body: message('lock', t.closedTitle, t.closed[found.why], '', [
          ...(found.why === 'arguments' || found.why === 'slow'
            ? [['restart', t.restart, 'main'] as ['restart', string, 'main']]
            : []),
        ]),
        actions: restart,
      };
    const { others } = found;
    const list = (title: string) => planners(others, this.#said(), title);
    const actions = {
      ...restart,
      ...this.#opening(others),
      new: async () => {
        await this.#options.mac.startNew();
        this.show('home');
      },
      import: () => this.importCopy(),
      // The page stays while the files come back; then the app looks again.
      'time-machine': () =>
        this.#help(t.timeMachineTitle, t.timeMachineText, true),
      'old-key': () => this.#help(t.oldKeyTitle, t.oldKeyText),
    };
    const newKeep = ['new', t.startNewKeep, 'main'] as [string, string, 'main'];
    const importCopy = ['import', t.importNewPlanner] as [string, string];
    const machine = ['time-machine', t.timeMachine] as [string, string];
    const again = ['restart', t.restart] as [string, string];
    switch (found.is) {
      case 'which':
        return {
          body: message('book', t.whichTitle, t.which, list(''), []),
          actions,
        };
      case 'gone':
        return {
          body:
            others.length > 0
              ? message('file', t.goneTitle, t.gone, list(t.others), [
                  ['new', t.startNew],
                  importCopy,
                  machine,
                ])
              : message('file', t.goneTitle, t.goneAll, '', [
                  machine,
                  importCopy,
                  ['new', t.startNew],
                ]),
          actions,
        };
      case 'key-refused':
        return {
          body: message('lock', t.lockedTitle, t.locked, list(t.others), [
            ['restart', t.restart, 'main'],
          ]),
          actions,
        };
      case 'key-damaged':
        return {
          body: message(
            'lock',
            t.keyDamagedTitle,
            t.keyDamaged,
            list(t.others),
            [newKeep, importCopy, machine]
          ),
          actions,
        };
      case 'key-foreign':
        return {
          body: message('lock', t.foreignTitle, t.foreign, list(t.others), [
            newKeep,
            importCopy,
            again,
            ['old-key', t.oldKey],
          ]),
          actions,
        };
      case 'too-new':
        return {
          body: message('book', t.tooNewTitle, t.tooNew, list(t.others), []),
          actions,
        };
      case 'unchecked':
        return {
          body: message('file', t.uncheckedTitle, t.unchecked, list(t.others), [
            ['restart', t.restart, 'main'],
          ]),
          actions,
        };
      case 'damaged': {
        const [newest] = found.earlier;
        if (!newest)
          return {
            body: message('file', t.noCopyTitle, t.noCopy, list(t.others), [
              newKeep,
              importCopy,
              machine,
            ]),
            actions,
          };
        return {
          body: message(
            'file',
            t.damagedTitle,
            t.damaged,
            copyFacts(newest, this.#said()) + list(t.others),
            [
              ['copy', t.useCopy, 'main'],
              ...(found.earlier.length > 1
                ? [['older', t.olderCopies] as [string, string]]
                : []),
              importCopy,
            ]
          ),
          actions: {
            ...actions,
            copy: () => this.#use(newest),
            older: () => this.#askWhichCopy(found.earlier),
          },
        };
      }
    }
  }

  #opening(others: OtherPlace[]): Record<string, Action> {
    return {
      open: async (index) => {
        const other = others[index];
        if (!other) return;
        await this.#options.mac.openOther(other.id);
        this.show('home');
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

  async #use(copy: Earlier): Promise<void> {
    try {
      await this.#options.mac.goBack(copy);
    } finally {
      this.show('home');
    }
  }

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
      body: importCheck({ name, made: file.made }, counts, this.#said(), fresh),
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
      notes.imported(
        await (fresh ? mac.importNew(file, choices) : mac.import(file, choices))
      );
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

  async #settled(): Promise<boolean> {
    return (await this.save()) || this.#boxes.goOnUnsaved();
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
