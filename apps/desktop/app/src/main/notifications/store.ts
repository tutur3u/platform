import {
  NOTIFICATION_MAX_BATCH,
  NOTIFICATION_PAGE_SIZE,
  type NotificationFilter,
  type NotificationItem,
  type NotificationsPage,
  type NotificationsReason,
  type SetReadResult,
} from '../../shared/notifications/calls.ts';
import type { Identity } from '../identity.ts';
import {
  type CachedPage,
  computeUnreadByApp,
  pageAfterAllRead,
  pageAfterOneRead,
  pageKey,
  sameAppUnread,
} from './cached-page.ts';
import { ReadMarks } from './read-marks.ts';
import type { NotificationsStoreHost } from './store-host.ts';
import type { AppUnread, UnreadSource } from './unread-source.ts';
import {
  fetchNotificationsList,
  isUuid,
  type MainNotificationRecord,
  patchAllRead,
  patchOneRead,
} from './website.ts';

const RATE = { most: 30, within: 60_000 };

/**
 * Memory-only notification cache and single unread-count source.
 * Writes nothing to disk. Lock, offline, "This Mac", sign-out, unsure sign-in,
 * or account change immediately empties memory and drops every late answer.
 *
 * `load`, `setRead` and `markAllRead` may renew the sign-in. Their requests are
 * therefore not stopped on their way: the answer may bring the next sign-in.
 * Only the quiet fetch, which never renews it, is stopped.
 */
export class NotificationsStore implements UnreadSource {
  readonly #host: NotificationsStoreHost;
  readonly #clock: () => number;
  readonly #listeners = new Set<() => void>();
  readonly #inFlight = new Set<AbortController>();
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

  constructor(host: NotificationsStoreHost) {
    this.#host = host;
    this.#clock = host.clock ?? Date.now;
    this.#wasBlocked = this.#isBlocked();
  }

  #isBlocked(): boolean {
    return (
      this.#host.isLocked() || this.#host.isOffline() || this.#host.isHere()
    );
  }

  reason(): NotificationsReason {
    this.#guard();
    if (this.#host.isLocked()) return 'locked';
    if (this.#host.isOffline()) return 'offline';
    // The window also counts as this Mac while nobody is signed in.
    if (this.#person === null && !this.#isUnsure) return 'signed-out';
    if (this.#host.isHere()) return 'this-mac';
    return this.#isUnsure ? 'unsure' : 'ready';
  }

  /** Null whenever memory must stay empty. */
  unread(): number | null {
    this.#guard();
    return this.#unread;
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
   * Re-checks live lock, offline and "This Mac" state. Wipes immediately if
   * blocked (or `forceBlocked` is true, e.g. window closing) and fetches once
   * when returning from a blocked state while signed in.
   */
  syncAvailability(forceBlocked = false): void {
    const blocked = forceBlocked || this.#isBlocked();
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
    this.#isUnsure = true;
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
  async refresh(_byHand = false): Promise<void> {
    this.#guard();
    if (this.reason() !== 'ready' || this.#person === null) return;
    await this.#quietFetch(this.#person);
  }

  /** Cached initial page (unread, all workspaces) for the current person, or null. */
  initialPage(): NotificationsPage | null {
    this.#guard();
    if (this.reason() !== 'ready' || this.#person === null) return null;
    const cached = this.#pages.get(pageKey(this.#person, null, 'unread'));
    return cached ? this.#toPage(cached) : null;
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
    const lead = this.#records.get(id);
    if (!lead) return [];
    const ids: string[] = [];
    if (!lead.item.read) ids.push(lead.id);
    if (lead.stackSignature) {
      for (const rec of this.#records.values()) {
        if (
          rec.id !== lead.id &&
          rec.stackSignature === lead.stackSignature &&
          !rec.item.read
        ) {
          ids.push(rec.id);
          if (ids.length >= NOTIFICATION_MAX_BATCH) break;
        }
      }
    }
    return ids;
  }

  /** Whether a workspace id belongs to this person's current workspaces. */
  hasWorkspace(wsId: string): boolean {
    return isUuid(wsId) && this.#host.workspaces().some((ws) => ws.id === wsId);
  }

  async load(
    query: {
      filter: NotificationFilter;
      wsId: string | null;
      offset: number;
      refresh: boolean;
    },
    isCurrent: () => boolean
  ): Promise<NotificationsPage | null> {
    this.#guard();
    if (this.reason() !== 'ready' || !isCurrent()) return null;
    const person = this.#person;
    if (person === null) return null;
    if (query.wsId !== null && !this.hasWorkspace(query.wsId)) return null;

    const key = pageKey(person, query.wsId, query.filter);
    if (query.offset === 0 && !query.refresh) {
      const cached = this.#pages.get(key);
      if (cached) return this.#toPage(cached);
    }

    const before = await this.#host.person();
    if (before?.person !== person || this.reason() !== 'ready' || !isCurrent())
      return null;
    if (!this.#takeRateSlot()) throw new Error('Too many requests');

    const startGen = this.#generation;
    const controller = this.#beginFlight();
    try {
      const web = this.#host.webFor(
        person,
        () =>
          isCurrent() &&
          this.#generation === startGen &&
          this.reason() === 'ready'
      );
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

      return this.#storeListAnswer(
        person,
        query.wsId,
        query.filter,
        query.offset,
        answer.records,
        answer.total
      );
    } catch (error) {
      // Ended by a lock or another place or person. That is no failure.
      if (this.#generation !== startGen) return null;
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
        const web = this.#host.webFor(
          person,
          () =>
            isCurrent() &&
            this.#generation === startGen &&
            this.reason() === 'ready'
        );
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
      } catch {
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
      const web = this.#host.webFor(
        person,
        () =>
          isCurrent() &&
          this.#generation === startGen &&
          this.reason() === 'ready'
      );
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
      throw error;
    } finally {
      this.#endFlight(controller);
    }
  }

  async #quietFetch(person: string): Promise<void> {
    if (this.reason() !== 'ready' || this.#person !== person) return;
    const before = await this.#host.person();
    if (before?.person !== person || this.reason() !== 'ready') return;
    if (!this.#takeRateSlot()) return;

    const startGen = this.#generation;
    const controller = this.#beginFlight();
    try {
      const web = this.#host.webFor(
        person,
        // Nobody waits for it, so it leaves the renewal to others.
        () => this.#generation === startGen && this.reason() === 'ready',
        false
      );
      const answer = await fetchNotificationsList(
        web,
        {
          filter: 'unread',
          wsId: null,
          offset: 0,
          limit: NOTIFICATION_PAGE_SIZE,
        },
        this.#host.workspaces(),
        (sig) => this.#stackKeyFor(sig),
        controller.signal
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
        answer.total
      );
    } catch {
      // Missing or invalid answer never becomes a guessed zero.
    } finally {
      this.#endFlight(controller);
    }
  }

  #storeListAnswer(
    person: string,
    wsId: string | null,
    filter: NotificationFilter,
    offset: number,
    rawRecords: MainNotificationRecord[],
    rawTotal: number
  ): NotificationsPage {
    const now = this.#clock();
    this.#marks.prune(now);

    let suppressedUnread = 0;
    const adjusted: MainNotificationRecord[] = [];
    for (const record of rawRecords) {
      const effectiveRead = this.#marks.effectiveRead(record, now);
      const item: NotificationItem =
        effectiveRead === record.item.read
          ? record.item
          : { ...record.item, read: effectiveRead };
      const next: MainNotificationRecord = { ...record, item };
      this.#records.set(next.id, next);
      if (filter === 'unread' && next.item.read) {
        suppressedUnread += 1;
        continue;
      }
      adjusted.push(next);
    }

    const scopeMarkedAt = this.#marks.markedAtFor(wsId, now);
    let effectiveTotal = rawTotal;
    if (filter === 'unread') {
      if (scopeMarkedAt !== null && suppressedUnread > 0) {
        // Stale pre-markAllRead server response: only items newer than markAllRead count.
        const newerCount = adjusted.filter(
          (r) => Date.parse(r.item.createdAt) > scopeMarkedAt
        ).length;
        effectiveTotal = newerCount;
      } else {
        effectiveTotal = Math.max(adjusted.length, rawTotal - suppressedUnread);
      }
    }

    const key = pageKey(person, wsId, filter);
    const hasMore =
      filter === 'unread' && scopeMarkedAt !== null && suppressedUnread > 0
        ? false
        : offset + rawRecords.length < effectiveTotal;

    if (offset > 0) {
      const existing = this.#pages.get(key);
      // Store a later page only when it continues exactly what is in memory.
      if (!existing || existing.records.length !== offset) {
        return {
          filter,
          wsId,
          items: adjusted.map((rec) => rec.item),
          total: effectiveTotal,
          hasMore,
          fetchedAt: now,
          isLastLook: false,
        };
      }
      const mergedRecords = [
        ...existing.records,
        ...adjusted.filter(
          (row) => !existing.records.some((prev) => prev.id === row.id)
        ),
      ];
      const cached: CachedPage = {
        filter,
        wsId,
        records: mergedRecords,
        total: effectiveTotal,
        hasMore,
        fetchedAt: now,
      };
      this.#pages.set(key, cached);
      if (wsId === null && filter === 'unread') {
        const nextByApp = computeUnreadByApp(
          cached.records,
          cached.total,
          cached.hasMore
        );
        this.#setUnread(cached.total, nextByApp);
      }
      return this.#toPage(cached);
    }

    const cached: CachedPage = {
      filter,
      wsId,
      records: adjusted,
      total: effectiveTotal,
      hasMore,
      fetchedAt: now,
    };
    this.#pages.set(key, cached);

    if (wsId === null && filter === 'unread') {
      const nextByApp = computeUnreadByApp(
        cached.records,
        cached.total,
        cached.hasMore
      );
      this.#setUnread(cached.total, nextByApp);
    }
    return this.#toPage(cached);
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
      this.#setUnread(
        rootUnread.total,
        computeUnreadByApp(
          rootUnread.records,
          rootUnread.total,
          rootUnread.hasMore
        )
      );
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
      if (rootUnread) {
        this.#setUnread(
          rootUnread.total,
          computeUnreadByApp(
            rootUnread.records,
            rootUnread.total,
            rootUnread.hasMore
          )
        );
      }
    }
  }

  #stackKeyFor(signature: string): string {
    const existing = this.#stackKeys.get(signature);
    if (existing) return existing;
    const next = `s${this.#stackKeys.size + 1}`;
    this.#stackKeys.set(signature, next);
    return next;
  }

  #toPage(cached: CachedPage): NotificationsPage {
    return {
      filter: cached.filter,
      wsId: cached.wsId,
      items: cached.records.map((rec) => rec.item),
      total: cached.total,
      hasMore: cached.hasMore,
      fetchedAt: cached.fetchedAt,
      isLastLook: false,
    };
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
