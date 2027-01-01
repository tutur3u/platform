import {
  NOTIFICATION_MAX_BATCH,
  NOTIFICATION_PAGE_SIZE,
  type NotificationFilter,
  type NotificationsPage,
  type NotificationsReason,
  type SetReadResult,
} from '../../shared/notifications/calls.ts';
import type { Web } from '../account-web.ts';
import type { Identity } from '../identity.ts';
import {
  afterLook,
  type CachedPage,
  computeUnreadByApp,
  pageAfterAllRead,
  pageAfterOneRead,
  pageKey,
  sameAppUnread,
  stackUnreadIds,
  toPage,
} from './cached-page.ts';
import { readListAnswer } from './list-answer.ts';
import { ReadMarks } from './read-marks.ts';
import type { NotificationsStoreHost } from './store-host.ts';
import type { AppUnread, LookWhy, UnreadSource } from './unread-source.ts';
import {
  fetchNotificationsList,
  isSignInRefused,
  isUuid,
  type MainNotificationRecord,
  patchAllRead,
  patchOneRead,
} from './website.ts';

const RATE = { most: 30, within: 60_000 };
/** Between two looks that nobody has asked for by a click. */
const GAP_MS = 60_000;

/**
 * Memory-only notification cache and single unread-count source.
 * Writes nothing to disk. Lock, offline, no window, sign-out, unsure sign-in,
 * or account change immediately empties memory and drops every late answer.
 * The place that was chosen for the apps, also this Mac, changes nothing here.
 *
 * A request that may renew the sign-in is not stopped on its way: the answer
 * may bring the next sign-in. The quiet fetch renews it only near its end, and
 * then only a sign-out stops it, so that no late answer brings that back.
 */
export class NotificationsStore implements UnreadSource {
  readonly #host: NotificationsStoreHost;
  readonly #clock: () => number;
  readonly #listeners = new Set<() => void>();
  readonly #inFlight = new Set<AbortController>();
  /** Quiet requests that may renew a sign-in, and whether it is still there. */
  readonly #renewing = new Map<AbortController, () => Promise<boolean>>();
  readonly #pages = new Map<string, CachedPage>();
  readonly #records = new Map<string, MainNotificationRecord>();
  readonly #stackKeys = new Map<string, string>();
  readonly #marks = new ReadMarks();

  #person: string | null = null;
  /** Also until the sign-in has been read for the first time. */
  #isUnsure = true;
  #wasBlocked: boolean;
  #generation = 0;
  #fetchedFor: string | null = null;
  #unread: number | null = null;
  #unreadByApp: readonly AppUnread[] | null = null;
  #recent: number[] = [];
  #lookedAt = Number.NEGATIVE_INFINITY;
  /** The website has said no to this sign-in, so no look renews it by itself. */
  #isRefused = false;
  #looking: { round: number; done: Promise<unknown> } | null = null;

  constructor(host: NotificationsStoreHost) {
    this.#host = host;
    this.#clock = host.clock ?? Date.now;
    this.#wasBlocked = this.#isBlocked();
  }

  #isBlocked(): boolean {
    return (
      this.#host.isLocked() || this.#host.isOffline() || !this.#host.hasWindow()
    );
  }

  reason(): NotificationsReason {
    this.#guard();
    if (this.#host.isLocked()) return 'locked';
    if (this.#host.isOffline()) return 'offline';
    if (this.#person === null && !this.#isUnsure) return 'signed-out';
    return this.#isUnsure || !this.#host.hasWindow() ? 'unsure' : 'ready';
  }

  /** Null whenever memory must stay empty. */
  unread(): number | null {
    this.#guard();
    return this.#unread;
  }

  unreadOf(person: string): number | null {
    return this.#person === person ? this.unread() : null;
  }

  /** Changes whenever memory was emptied. */
  get round(): number {
    this.#guard();
    return this.#generation;
  }

  unreadByApp(): readonly AppUnread[] | null {
    this.#guard();
    return this.#unreadByApp;
  }

  onUnread(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Re-checks the lock, Offline mode and the window. Wipes immediately if
   * blocked, and fetches once when returning from that while signed in.
   */
  syncAvailability(): void {
    const blocked = this.#isBlocked();
    const wasBlocked = this.#wasBlocked;
    this.#wasBlocked = blocked;
    if (blocked) {
      this.#wipe();
      return;
    }
    if (wasBlocked && this.reason() === 'ready' && this.#person !== null)
      void this.#quietFetch(this.#person);
  }

  signInChanging(): void {
    for (const [request, isThere] of this.#renewing)
      void isThere().then(
        (is) => is || request.abort(),
        () => {}
      );
    this.#isUnsure = true;
    this.#isRefused = false;
    this.#wipe();
  }

  signInSettled(next: Identity | null | undefined): void {
    if (next === undefined) {
      // A sign-in that cannot be read is still somebody's: empty memory, unsure.
      this.#person = null;
      this.#fetchedFor = null;
      this.#isUnsure = true;
      this.#wipe();
      return;
    }
    const person = next?.person ?? null;
    const changed = person !== this.#person;
    const wasUnsure = this.#isUnsure;
    this.#isUnsure = false;
    if (changed || person === null) {
      this.#person = person;
      this.#fetchedFor = null;
      this.#wipe();
    }
    this.#wasBlocked = this.#isBlocked();
    if (
      person !== null &&
      this.reason() === 'ready' &&
      (this.#fetchedFor !== person || wasUnsure)
    ) {
      this.#fetchedFor = person;
      void this.#quietFetch(person);
    }
  }

  /** Refreshes the unread list once if allowed. Quiet when blocked. */
  async refresh(why: LookWhy = 'timer'): Promise<void> {
    this.#guard();
    if (this.reason() !== 'ready' || this.#person === null) return;
    // One that is on its way answers this question too.
    if (this.#looking?.round === this.#generation)
      return void (await this.#looking.done);
    const isWanted = why === 'click';
    if (!isWanted && this.#clock() - this.#lookedAt < GAP_MS) return;
    // A Mac that nobody uses keeps no sign-in alive.
    const mayRenew =
      isWanted ||
      (!this.#isRefused && (why === 'focus' || this.#host.isWatched()));
    // After a lock or a sign-in the page asks by itself, and isn't told.
    if (await this.#quietFetch(this.#person, mayRenew)) this.#host.looked?.();
  }

  /** Cached initial page (unread, all workspaces) for the current person, or null. */
  initialPage(): NotificationsPage | null {
    this.#guard();
    if (this.reason() !== 'ready' || this.#person === null) return null;
    const cached = this.#pages.get(pageKey(this.#person, null, 'unread'));
    return cached ? toPage(cached) : null;
  }

  /** Looks up the checked target URL in main for an id in this person's list. */
  targetFor(id: string): string | null {
    this.#guard();
    if (this.reason() !== 'ready' || !isUuid(id)) return null;
    return this.#records.get(id)?.targetUrl ?? null;
  }

  /** Unread ids in main belonging to the same row/stack as `id` (up to batch cap). */
  stackUnreadIdsFor(id: string): readonly string[] {
    this.#guard();
    if (this.reason() !== 'ready' || !isUuid(id)) return [];
    return stackUnreadIds(this.#records, id);
  }

  /** Whether a workspace id belongs to this person's current workspaces. */
  hasWorkspace(wsId: string): boolean {
    return isUuid(wsId) && this.#host.workspaces().some((ws) => ws.id === wsId);
  }

  /** `later`: it would renew the sign-in, and nobody has clicked for that. */
  async load(
    query: {
      filter: NotificationFilter;
      wsId: string | null;
      offset: number;
      refresh: boolean;
      /** Somebody has clicked for it, so it may renew the sign-in. */
      byClick?: boolean;
    },
    isCurrent: () => boolean
  ): Promise<NotificationsPage | 'later' | null> {
    this.#guard();
    if (this.reason() !== 'ready' || !isCurrent()) return null;
    const person = this.#person;
    if (person === null) return null;
    if (query.wsId !== null && !this.hasWorkspace(query.wsId)) return null;

    const key = pageKey(person, query.wsId, query.filter);
    if (query.offset === 0 && !query.refresh) {
      const cached = this.#pages.get(key);
      if (cached) return toPage(cached);
    }

    const [before, endsSoon] = await Promise.all([
      this.#host.person(),
      this.#host.signIn().endsSoon(),
    ]);
    if (before?.person !== person || this.reason() !== 'ready' || !isCurrent())
      return null;
    const mayRenew =
      query.byClick || (!this.#isRefused && this.#host.isWatched());
    if (endsSoon && !mayRenew) return 'later';
    if (!this.#takeRateSlot()) throw new Error('Too many requests');

    const startGen = this.#generation;
    const controller = this.#beginFlight();
    try {
      const web = this.#webFor(person, isCurrent, mayRenew);
      const answer = await fetchNotificationsList(
        web,
        {
          filter: query.filter,
          wsId: query.wsId,
          offset: query.offset,
          limit: NOTIFICATION_PAGE_SIZE,
        },
        this.#host.workspaces(),
        // A late answer leaves nothing behind either.
        (sig) => (this.#generation === startGen ? this.#stackKeyFor(sig) : '')
      );
      const after = await this.#host.person();
      if (
        controller.signal.aborted ||
        this.#generation !== startGen ||
        this.#person !== person ||
        after?.person !== person ||
        this.reason() !== 'ready' ||
        !isCurrent()
      )
        return null;

      const page = this.#storeListAnswer(
        person,
        query.wsId,
        query.filter,
        query.offset,
        answer.records,
        answer.total
      );
      this.#isRefused = false;
      // Another list says nothing of the whole number, which stands beside it.
      if (query.wsId !== null || query.filter !== 'unread')
        void this.refresh(
          query.byClick && this.#unread === null ? 'click' : 'timer'
        );
      return page;
    } catch (error) {
      // Ended by a lock or another place or person. That is no failure.
      if (this.#generation !== startGen) return null;
      if (!this.#noteRefusal(error) && this.#isRefused && !query.byClick)
        return 'later';
      throw error;
    } finally {
      this.#endFlight(controller);
    }
  }

  /**
   * Marks known notification ids read or unread, one after the other,
   * counting each request against the rate limit and re-checking identity
   * before every request. Returns null if refused before starting.
   */
  async setRead(
    ids: readonly string[],
    read: boolean,
    isCurrent: () => boolean
  ): Promise<SetReadResult | null> {
    this.#guard();
    if (this.reason() !== 'ready' || !isCurrent()) return null;
    const person = this.#person;
    if (person === null) return null;
    if (ids.length === 0 || ids.length > NOTIFICATION_MAX_BATCH) return null;
    const unique = [...new Set(ids)];
    if (unique.length !== ids.length) return null;
    // Every id must stand in this person's current list in main.
    if (!unique.every((id) => isUuid(id) && this.#records.has(id))) return null;

    const startGen = this.#generation;
    const updated: string[] = [];
    const failed: string[] = [];

    for (let index = 0; index < unique.length; index += 1) {
      const id = unique[index];
      if (!id) continue;
      const before = await this.#host.person();
      if (
        this.#generation !== startGen ||
        this.#person !== person ||
        before?.person !== person ||
        this.reason() !== 'ready' ||
        !isCurrent()
      ) {
        failed.push(...unique.slice(index));
        break;
      }
      if (!this.#takeRateSlot()) {
        failed.push(...unique.slice(index));
        break;
      }
      const controller = this.#beginFlight();
      try {
        const web = this.#webFor(person, isCurrent);
        await patchOneRead(web, id, read);
        const after = await this.#host.person();
        if (
          controller.signal.aborted ||
          this.#generation !== startGen ||
          this.#person !== person ||
          after?.person !== person ||
          this.reason() !== 'ready' ||
          !isCurrent()
        ) {
          failed.push(...unique.slice(index));
          break;
        }
        updated.push(id);
        this.#recordOneRead(person, id, read);
      } catch (error) {
        if (this.#generation === startGen && this.#noteRefusal(error)) {
          failed.push(...unique.slice(index));
          break;
        }
        failed.push(id);
      } finally {
        this.#endFlight(controller);
      }
    }

    return { updated, failed };
  }

  async markAllRead(
    wsId: string | null,
    isCurrent: () => boolean
  ): Promise<{ marked: true; wsId: string | null } | null> {
    this.#guard();
    if (this.reason() !== 'ready' || !isCurrent()) return null;
    const person = this.#person;
    if (person === null) return null;
    if (wsId !== null && !this.hasWorkspace(wsId)) return null;

    const before = await this.#host.person();
    if (before?.person !== person || this.reason() !== 'ready' || !isCurrent())
      return null;
    if (!this.#takeRateSlot()) throw new Error('Too many requests');

    const startGen = this.#generation;
    const controller = this.#beginFlight();
    try {
      const web = this.#webFor(person, isCurrent);
      await patchAllRead(web, wsId);
      const after = await this.#host.person();
      if (
        controller.signal.aborted ||
        this.#generation !== startGen ||
        this.#person !== person ||
        after?.person !== person ||
        this.reason() !== 'ready'
      )
        return null;

      this.#recordAllRead(person, wsId);
      return { marked: true, wsId };
    } catch (error) {
      // Ended by a lock or another place or person. That is no failure.
      if (this.#generation !== startGen) return null;
      this.#noteRefusal(error);
      throw error;
    } finally {
      this.#endFlight(controller);
    }
  }

  /**
   * A request may wait before it goes. By then it can be over, or another one
   * has heard that the website refuses the sign-in, and none is sent after it.
   */
  #webFor(person: string, isCurrent: () => boolean, mayRenew = true): Web {
    const startGen = this.#generation;
    const wasRefused = this.#isRefused;
    const isWanted = () =>
      isCurrent() &&
      this.#generation === startGen &&
      this.reason() === 'ready' &&
      (wasRefused || !this.#isRefused);
    return this.#host.webFor(person, isWanted, mayRenew);
  }

  #quietFetch(person: string, mayRenew = !this.#isRefused) {
    const done = this.#look(person, mayRenew).finally(() => {
      if (this.#looking === mine) this.#looking = null;
    });
    const mine = { round: this.#generation, done };
    this.#looking = mine;
    return done;
  }

  /** True if the list or the number is another one now. */
  async #look(person: string, mayRenew: boolean): Promise<boolean | undefined> {
    if (this.reason() !== 'ready' || this.#person !== person) return;
    const startGen = this.#generation;
    const wasRefused = this.#isRefused;
    const signIn = this.#host.signIn();
    const [before, endsSoon] = await Promise.all([
      this.#host.person(),
      signIn.endsSoon(),
    ]).catch(() => [undefined, false] as const);
    if (
      before?.person !== person ||
      this.#generation !== startGen ||
      this.#isRefused !== wasRefused ||
      this.reason() !== 'ready'
    )
      return;
    if ((endsSoon && !mayRenew) || !this.#takeRateSlot()) return;
    // One that asks nothing does not hold back the next.
    this.#lookedAt = this.#clock();

    const shown = this.#seen(person);
    const controller = this.#beginFlight();
    const signedOut = new AbortController();
    if (endsSoon) this.#renewing.set(signedOut, signIn.isThere);
    try {
      const web = this.#webFor(person, () => true, endsSoon);
      const answer = await fetchNotificationsList(
        web,
        {
          filter: 'unread',
          wsId: null,
          offset: 0,
          limit: NOTIFICATION_PAGE_SIZE,
        },
        this.#host.workspaces(),
        // A late answer leaves nothing behind either.
        (sig) => (this.#generation === startGen ? this.#stackKeyFor(sig) : ''),
        endsSoon ? signedOut.signal : controller.signal
      );
      const after = await this.#host.person();
      if (
        controller.signal.aborted ||
        this.#generation !== startGen ||
        this.#person !== person ||
        after?.person !== person ||
        this.reason() !== 'ready'
      )
        return;

      this.#storeListAnswer(
        person,
        null,
        'unread',
        0,
        answer.records,
        answer.total,
        true
      );
      this.#isRefused = false;
      return this.#seen(person) !== shown;
    } catch (error) {
      // Missing or invalid answer never becomes a guessed zero.
      if (this.#generation === startGen) this.#noteRefusal(error);
    } finally {
      this.#renewing.delete(signedOut);
      this.#endFlight(controller);
    }
  }

  /**
   * A sign-in that the website has ended has no number. An open page keeps its
   * list and hears nothing, so that it doesn't ask again by itself.
   */
  #noteRefusal(error: unknown): boolean {
    if (!isSignInRefused(error)) return false;
    this.#isRefused = true;
    this.#setUnread(null, null);
    return true;
  }

  /** What the list and the number are made of now. */
  #seen(person: string): string {
    const page = this.#pages.get(pageKey(person, null, 'unread'));
    return `${this.#unread} ${page?.records.map(({ id }) => id).join(' ')}`;
  }

  #storeListAnswer(
    person: string,
    wsId: string | null,
    filter: NotificationFilter,
    offset: number,
    rawRecords: MainNotificationRecord[],
    rawTotal: number,
    isLook = false
  ): NotificationsPage {
    const now = this.#clock();
    const isWhole = wsId === null && filter === 'unread';
    if (isWhole) this.#lookedAt = now;
    const { all, records, total, hasMore } = readListAnswer(
      { records: rawRecords, total: rawTotal, wsId, filter, offset },
      this.#marks,
      now
    );
    for (const record of all) this.#records.set(record.id, record);

    const key = pageKey(person, wsId, filter);
    const known = this.#pages.get(key);
    const existing = offset > 0 ? known : undefined;
    const next: CachedPage = {
      ...{ filter, wsId, records, total, hasMore },
      fetchedAt: now,
    };
    // Store a later page only when it continues exactly what is in memory.
    if (offset > 0 && existing?.records.length !== offset) return toPage(next);
    const before = existing?.records ?? [];
    const whole: CachedPage = {
      ...next,
      records: [
        ...before,
        ...records.filter((row) => !before.some(({ id }) => id === row.id)),
      ],
    };
    const cached = isLook ? afterLook(known, whole) : whole;
    this.#pages.set(key, cached);
    if (isWhole) this.#count(cached);
    return toPage(cached);
  }

  /** The number is that of the list of everything that is unread. */
  #count({ records, total, hasMore }: CachedPage): void {
    this.#setUnread(total, computeUnreadByApp(records, total, hasMore));
  }

  #recordOneRead(person: string, id: string, read: boolean): void {
    const now = this.#clock();
    this.#marks.confirm(id, read, now);
    const existing = this.#records.get(id);
    const prevRead = existing?.item.read ?? null;
    if (existing) {
      const updatedRecord: MainNotificationRecord = {
        ...existing,
        item: { ...existing.item, read },
      };
      this.#records.set(id, updatedRecord);
    }

    for (const [key, page] of this.#pages) {
      if (!key.startsWith(`${person}|`)) continue;
      const next = pageAfterOneRead(page, id, read, existing, prevRead);
      if (next) this.#pages.set(key, next);
    }

    const rootUnread = this.#pages.get(pageKey(person, null, 'unread'));
    if (rootUnread) {
      this.#count(rootUnread);
    } else if (
      this.#unread !== null &&
      prevRead !== null &&
      prevRead !== read
    ) {
      const nextCount = Math.max(0, this.#unread + (read ? -1 : 1));
      this.#setUnread(nextCount, nextCount === 0 ? [] : null);
    }
  }

  #recordAllRead(person: string, wsId: string | null): void {
    const now = this.#clock();
    this.#marks.markAll(wsId, now);
    for (const [id, rec] of this.#records) {
      if (wsId === null || rec.wsId === wsId) {
        this.#records.set(id, { ...rec, item: { ...rec.item, read: true } });
        this.#marks.confirm(id, true, now);
      }
    }

    for (const [key, page] of this.#pages) {
      if (!key.startsWith(`${person}|`)) continue;
      this.#pages.set(key, pageAfterAllRead(page, wsId, now));
    }

    if (wsId === null) {
      this.#setUnread(0, []);
    } else {
      const rootUnread = this.#pages.get(pageKey(person, null, 'unread'));
      if (rootUnread) this.#count(rootUnread);
      // Not every unread one is known here, so the website counts them again.
      if (!rootUnread || rootUnread.hasMore)
        void Promise.resolve(this.#looking?.done).then(() =>
          this.refresh('click')
        );
    }
  }

  #stackKeyFor(signature: string): string {
    const existing = this.#stackKeys.get(signature);
    if (existing) return existing;
    const next = `s${this.#stackKeys.size + 1}`;
    this.#stackKeys.set(signature, next);
    return next;
  }

  #guard(): void {
    if (this.#isBlocked()) {
      this.#wasBlocked = true;
      this.#wipe();
    }
  }

  #wipe(): void {
    this.#generation += 1;
    for (const controller of this.#inFlight) controller.abort();
    this.#inFlight.clear();
    this.#pages.clear();
    this.#records.clear();
    this.#stackKeys.clear();
    this.#marks.clear();
    // Both must be null BEFORE listeners run.
    this.#setUnread(null, null);
  }

  #setUnread(
    next: number | null,
    nextByApp: readonly AppUnread[] | null
  ): void {
    if (next === this.#unread && sameAppUnread(nextByApp, this.#unreadByApp))
      return;
    this.#unread = next;
    this.#unreadByApp = nextByApp;
    for (const listener of this.#listeners) listener();
  }

  #takeRateSlot(): boolean {
    const now = this.#clock();
    this.#recent = this.#recent.filter((at) => now - at < RATE.within);
    if (this.#recent.length >= RATE.most) return false;
    this.#recent.push(now);
    return true;
  }

  #beginFlight(): AbortController {
    const controller = new AbortController();
    this.#inFlight.add(controller);
    return controller;
  }

  #endFlight(controller: AbortController): void {
    this.#inFlight.delete(controller);
  }
}
