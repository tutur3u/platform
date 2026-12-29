import type { Left } from '../main/synced/account.ts';
import type { Keep } from '../main/synced/outbox.ts';
import type { SyncView } from '../main/synced/route.ts';
import type { Problem } from '../main/synced/workspace.ts';
import { ask, type Page, read } from './api.ts';
import { shortDate } from './dates.ts';
import { button, choice, h, redraw } from './dom.ts';
import { syncText, type SyncText } from './synctext.ts';

/** What the bar needs of the screen below it. */
type Screen = {
  /** The entry that is open beside the list. */
  readonly openId: string | null;
  save(): Promise<boolean>;
  close(): Promise<void>;
  open(id: string): Promise<void>;
  show(at: string): Promise<void>;
  refresh(): Promise<void>;
  /** Hides what is open. Nothing that is typed there is lost. */
  cover(is: boolean): void;
  /** All that is on it belongs to another place, and so does its "Undo". */
  forget(): void;
  /** Nothing new may begin until the answer is there. */
  hold(is: boolean): void;
};

const HERE = 'mac';
const AGAIN_MS = 2_000;

/** In a few words, how the sync is doing. */
export function statusOf(view: SyncView, t: SyncText): string {
  const { connection, waiting, problems, places, at } = view;
  if (connection === 'sign-in') return t.signInAgain;
  if (view.isUnreadable) return t.unreadable;
  if (connection === 'update') return t.update;
  if (problems.length > 0) return t.needsYou(problems.length);
  if (at && !places.find(({ id }) => id === at)?.isReady) return t.notReady;
  if (view.isOffline || connection === 'offline')
    return waiting > 0 ? t.offlineWaiting(waiting) : t.offline;
  if (waiting > 0) return t.waiting(waiting);
  return view.isSyncing ? t.syncing : t.synced;
}

/**
 * Above Tasks, where workspaces are kept on this Mac too: which one shows, how
 * its sync is doing, and what needs the person.
 */
export class SyncBar {
  readonly root: HTMLElement;
  readonly #page: Page;
  readonly #screen: Screen;
  readonly #t: SyncText;
  readonly #notice = h('p', { class: 'sync-notice', role: 'note' });
  readonly #line = h('div', { class: 'sync-line' });
  readonly #said = h('div', { hidden: true });
  readonly #problems = h('div', { class: 'sync-problems' });
  #view: SyncView | null = null;
  #isOn = false;
  #isBusy = false;

  constructor(page: Page, screen: Screen) {
    this.#page = page;
    this.#screen = screen;
    this.#t = syncText(page.language);
    this.root = h(
      'section',
      { class: 'sync', hidden: true, 'aria-label': this.#t.label },
      this.#notice,
      this.#line,
      this.#said,
      this.#problems
    );
  }

  /** Only once the app has said that it keeps workspaces too. */
  start(): void {
    if (this.#isOn) return;
    this.#isOn = true;
    void this.#follow();
  }

  get isElsewhere(): boolean {
    return Boolean(this.#view?.at);
  }
  /** Whose entries are on the screen. Undefined without any of this. */
  get place(): string | null | undefined {
    return this.#view?.place;
  }
  #isOpen(view = this.#view): boolean {
    if (!view?.at) return true;
    return view.places.some(({ id, isReady }) => id === view.at && isReady);
  }

  /** The screen may show only what is open to this person now. */
  async #take(view: SyncView): Promise<void> {
    const [old, screen] = [this.#view, this.#screen];
    const wasOpen = this.#isOpen();
    this.#view = view;
    const isOpen = this.#isOpen();
    const isOther = old !== null && old.place !== view.place;
    if (isOther || wasOpen !== isOpen) {
      screen.forget();
      this.#lists.clear();
    }
    screen.cover(!isOpen);
    // Before anything has to be waited for: old cards may say too much.
    if (isOther || wasOpen !== isOpen) this.#draw();
    if (isOther && screen.openId !== null) await screen.close();
  }

  /** What a name was before somebody began to change it. */
  async saw(id: string, name: string): Promise<void> {
    if (this.isElsewhere)
      await ask('syncSaw', { kind: 'list', id, fields: { name } });
  }

  async #follow(): Promise<void> {
    for (;;) {
      const answer = this.#view
        ? await ask('syncAfter', { news: this.#view.news })
        : await ask('sync');
      if (!answer.ok) {
        await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
        continue;
      }
      const view = answer.value as SyncView;
      const isNew = view.news !== this.#view?.news;
      await this.#take(view);
      if (!isNew) continue;
      this.#draw();
      await this.#renew();
    }
  }

  /** Draws the lists again, and an open entry that is older than they are. */
  async #renew(): Promise<void> {
    const screen = this.#screen;
    // On another screen these are the lists of this Mac. It draws itself when
    // it is shown again.
    if (!this.root.isConnected) return;
    await screen.refresh();
    const id = screen.openId;
    if (!id || !this.isElsewhere || !this.#isOpen()) return;
    const isStale = await read('syncStale', { kind: 'task', id }, false);
    // Somebody is in there now. If they change the same part, they are asked.
    if (!isStale || document.hasFocus() || screen.openId !== id) return;
    await screen.close();
    if (screen.openId === null) await screen.open(id);
  }

  /** One after the other, and with the buttons off meanwhile. */
  async #do(run: () => Promise<unknown>): Promise<void> {
    if (this.#isBusy) return;
    this.#isBusy = true;
    this.#line.inert = true;
    try {
      await run();
    } finally {
      const answer = await ask('sync');
      if (answer.ok) await this.#take(answer.value as SyncView);
      this.#isBusy = false;
      this.#line.inert = false;
      this.#draw();
      this.#screen.hold(false);
      if (this.root.isConnected) await this.#screen.refresh();
    }
  }

  /**
   * Out of this place. Nothing can be typed or opened from the first question
   * on, until the bar knows where it is. `run`: whether that worked.
   */
  async #leaving(run: () => Promise<boolean>): Promise<void> {
    let isGone = false;
    await this.#do(async () => {
      this.#screen.hold(true);
      isGone = (await this.#isClear()) && (await run());
    });
    if (isGone) await this.#screen.show('open');
  }

  /** Nothing that is typed may be left behind, or go to another place. */
  async #isClear(): Promise<boolean> {
    if (!(await this.#screen.save())) return false;
    await this.#screen.close();
    return this.#screen.openId === null;
  }

  #goTo(place: string): void {
    void this.#leaving(async () => {
      const answer = await ask('syncPlace', {
        place: place === HERE ? null : place,
      });
      return answer.ok;
    });
  }

  #signIn(person: string): void {
    void this.#do(async () => {
      const isIn = await read('syncSignIn', { person }, false);
      this.#say(isIn ? null : this.#t.signInFailed);
    });
  }

  #signOut(): void {
    void this.#leaving(async () => {
      const left = await read<Left | null>('syncSignOut', {}, null);
      if (left?.is === 'done') {
        this.#say(null);
        return true;
      }
      const t = this.#t;
      const count = left?.waiting ?? 0;
      const why = left?.is === 'unsent' && left.isUnreadable;
      const text = count > 0 ? t.notSignedOut(count) : t.notConfirmed;
      this.#say(why ? t.unreadable : text, [
        button(t.tryAgain, () => this.#signOut(), { kind: 'main' }),
        button(t.stay, () => this.#say(null)),
      ]);
      return false;
    });
  }

  #say(text: string | null, buttons: HTMLElement[] = []): void {
    this.#said.hidden = text === null;
    this.#said.replaceChildren(
      ...(text === null
        ? []
        : [
            h(
              'div',
              { class: 'not-saved', role: 'alert' },
              h('p', null, text),
              h('div', null, ...buttons)
            ),
          ])
    );
  }

  #draw(): void {
    const view = this.#view;
    this.root.hidden = !view;
    if (!view) return;
    const t = this.#t;
    const { person, people, places, connection, isOffline } = view;
    const isOver = connection === 'sign-in';
    const again = people.filter(({ name }) => !person || name === person);
    this.#notice.textContent = view.at ? t.testHere : t.test;
    this.#notice.className = view.at ? 'sync-notice here' : 'sync-notice';
    redraw(
      this.#line,
      person &&
        choice(
          [
            [HERE, t.thisMac],
            ...places.map(({ id, name, isReady }): [string, string] => [
              id,
              isReady ? name : t.preparing(name),
            ]),
          ],
          view.at ?? HERE,
          (place) => this.#goTo(place),
          { 'aria-label': t.place, 'data-key': 'sync-place' }
        ),
      person &&
        h(
          'span',
          { class: 'quiet sync-status', role: 'status' },
          statusOf(view, t)
        ),
      ...(!person || isOver
        ? again.map(({ id, name }) =>
            button(t.signInAs(name), () => this.#signIn(id), {
              'data-key': `sync-in-${id}`,
            })
          )
        : [
            button(t.syncNow, () => void this.#do(() => ask('syncNow')), {
              'data-key': 'sync-now',
              disabled: isOffline,
            }),
            button(
              isOffline ? t.goOnline : t.goOffline,
              () => void this.#do(() => ask('syncOffline', { is: !isOffline })),
              { 'data-key': 'sync-offline', 'aria-pressed': isOffline }
            ),
          ]),
      person &&
        button(t.signOut, () => this.#signOut(), {
          kind: 'plain',
          'data-key': 'sync-out',
          title: t.signedInAs(person),
        })
    );
    redraw(
      this.#problems,
      ...view.problems.map((problem) => this.#problem(problem))
    );
  }

  #problem(problem: Problem): HTMLElement {
    const t = this.#t;
    const { id, version, name, mine, theirs, why } = problem;
    const isChoice = problem.is === 'conflict' && theirs !== null;
    const isDeletion = isChoice && problem.part === 'trash' && !!mine.trash;
    const isList = isDeletion && problem.kind === 'list';
    const isTrashed =
      isChoice && problem.part !== 'trash' && theirs.trash !== null;
    const text = isList
      ? t.listStays
      : isTrashed
        ? t.trashedElsewhere
        : isChoice || problem.is === 'conflict'
          ? t.changedElsewhere
          : why === 'no-access'
            ? t.noAccess
            : t.notTaken;
    const choose = (keep: Keep) => () =>
      void this.#do(() => ask('syncChoose', { change: id, keep, version }));
    const words = this.#words(mine);
    // Whoever deletes it has to see what somebody else wrote in there.
    const isNew = isDeletion && problem.changed.length > 0;
    const like = isNew
      ? Object.fromEntries(problem.changed.map((field) => [field, true]))
      : mine;
    return h(
      'div',
      { class: 'not-saved', role: 'group', 'aria-label': name },
      h('p', null, h('strong', null, name || this.#page.t.noTitle), text),
      h(
        'dl',
        null,
        h('dt', null, t.mine),
        h('dd', null, words),
        ...(isChoice && theirs
          ? [h('dt', null, t.theirs), h('dd', null, this.#words(theirs, like))]
          : [])
      ),
      h(
        'div',
        null,
        isChoice &&
          !isList &&
          button(t.keepMine, choose('mine'), { kind: 'main' }),
        isChoice &&
          button(isList ? t.keepList : t.keepTheirs, choose('theirs')),
        button(t.copy, () => void ask('copyText', { text: words })),
        problem.is === 'refused' && button(t.discard, choose('discard'))
      )
    );
  }

  /** The changed part in words. `like`: only the same fields as in there. */
  #words(value: Record<string, unknown>, like = value): string {
    const t = this.#t;
    const { t: words, language, now } = this.#page;
    const day = (at: unknown) =>
      typeof at === 'number'
        ? shortDate(new Date(at), language, now())
        : words.noDate;
    const said: string[] = [];
    for (const name of Object.keys(like)) {
      const one = value[name];
      if (name === 'name' || name === 'description')
        said.push(String(one || (name in value ? t.empty : '')));
      else if (name === 'start') said.push(`${words.start}: ${day(one)}`);
      else if (name === 'end') said.push(`${words.due}: ${day(one)}`);
      else if (name === 'completed')
        said.push(one === null ? t.isOpen : t.isDone);
      else if (name === 'priority')
        said.push(
          typeof one === 'string'
            ? words[one as 'critical' | 'high' | 'normal' | 'low']
            : words.noPriority
        );
      else if (name === 'trash')
        said.push(one === null ? t.notInTrash : t.inTrash);
      else if (name === 'status' || name === 'colour') said.push(String(one));
      else if (name === 'list')
        said.push(`${words.list}: ${this.#listName(String(one))}`);
    }
    return said.filter(Boolean).join('\n');
  }

  #listName(id: string): string {
    return this.#lists.get(id) ?? '…';
  }
  readonly #lists = new Map<string, string>();
  /** The names of the lists, for a task that was moved. */
  know(lists: { id: string; name: string }[]): void {
    for (const { id, name } of lists) this.#lists.set(id, name);
  }
}
