import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  UpdateDriver,
  UpdateFault,
  UpdateNews,
  UpdateProgress,
  UpdateStep,
} from '../../shared/updates.ts';
import { writeWhole } from '../this-mac/disk.ts';
import { read } from './journal.ts';
import { lastLook, waitAfter } from './last-look.ts';
import {
  isUpdate,
  type Offer,
  OfferOver,
  type Rule,
  UpdateFailed,
} from './offer.ts';
import { ATTEMPTED, receive, slotOf } from './receive.ts';
import { latestOffer, type Store } from './store.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type Updater = {
  /** The folder of the updater, outside of the data of the app. */
  root: string;
  /** The name of the app folder, such as "Tuturuuu (Dev).app". */
  name: string;
  /** The app that runs, and its build. */
  live: string;
  build: string;
  rule: Rule;
  /** The nearest one first. None of them is trusted. */
  stores: readonly Store[];
  assess(app: string, offer: Offer): Promise<void>;
  /**
   * The person wants it now. The app asks what it has to, and then ends for this
   * very build. False: it stays open.
   */
  leave(slot: string, offer: Offer): Promise<boolean>;
  changed(): void;
  /** The copies of the data that are kept, once they have been counted. */
  copies?(): UpdateNews['copies'];
  now?(): number;
  free?(root: string): Promise<number>;
};

type Kept = { auto: boolean; checkedAt: number | null };
/** A file that can't be understood allows nothing by itself. */
function keptIn(path: string): Kept {
  if (!existsSync(path)) return { auto: true, checkedAt: null };
  try {
    const { auto, checkedAt } = JSON.parse(readFileSync(path, 'utf8'));
    return {
      auto: auto === true,
      checkedAt: Number.isSafeInteger(checkedAt) ? checkedAt : null,
    };
  } catch {
    return { auto: false, checkedAt: null };
  }
}

/** Whether the copy was not as it should be, or the new app didn't start. */
function whyTried(slot: string): UpdateFault {
  try {
    const { outcome } = read(join(slot, 'outcome.json')) as {
      outcome?: unknown;
    };
    return outcome === 'refused' ? 'refused' : 'skipped';
  } catch {
    return 'skipped';
  }
}

/**
 * Looks for a signed offer, loads what is missing and sets it aside. It never
 * ends the app by itself: only the person's word does.
 */
export function createUpdates(host: Updater) {
  const { root, name, live, build, rule, stores, changed } = host;
  const now = host.now ?? Date.now;
  const seen = join(root, 'issued');
  const file = join(root, 'updates.json');
  const kept = keptIn(file);
  let is: UpdateNews['is'] = 'idle';
  let offer: Offer | null = null;
  let slot: string | null = null;
  let progress: UpdateProgress | null = null;
  let endedAt: number | undefined;
  let step: UpdateStep = 'check';
  let why: UpdateFault = 'unknown';
  let isBusy = false;
  let isLeaving = false;
  let refusals = 0;
  let due = 0;
  let calledOff = new AbortController();

  const show = (next: UpdateNews['is']) => {
    is = next;
    changed();
  };
  const save = (next: Kept) => {
    writeWhole(file, JSON.stringify(next));
    Object.assign(kept, next);
  };
  const isOver = () => offer !== null && offer.expires <= now();

  async function look(accepted: boolean): Promise<void> {
    const { signal } = calledOff;
    step = 'check';
    show('checking');
    const found = await latestOffer(stores, rule, signal, now);
    // What is remembered here keeps an older offer out from now on.
    const isNew = isUpdate(found, seen, build);
    try {
      save({ ...kept, checkedAt: now() });
    } catch {
      console.warn('[updates] The time of the check could not be saved');
    }
    offer = isNew ? found : null;
    if (!isNew) {
      refusals = 0;
      return show('none');
    }
    if (existsSync(join(slotOf(root, found), ATTEMPTED))) {
      step = 'install';
      throw new UpdateFailed(whyTried(slotOf(root, found)));
    }
    if (!kept.auto && !accepted) return show('available');
    step = 'download';
    const [near, ...others] = stores;
    const store = others[0] ?? near;
    if (!store || !near) throw new UpdateFailed('unknown');
    slot = await receive({
      ...{ root, name, installed: live, offer: found, store, signal, now },
      ...(others.length > 0 && { near }),
      ...(host.free && { free: host.free }),
      assess: host.assess,
      progress(part) {
        // All of it is here. It is put together and verified now.
        const isWhole = part.done === part.total;
        progress = isWhole ? null : part;
        if (isWhole) step = 'prepare';
        show(isWhole ? 'preparing' : 'loading');
      },
    });
    refusals = 0;
    show('ready');
  }

  /** Whatever it was, the app that runs stays as it is. */
  function failed(error: unknown, byHand: boolean, before: UpdateNews['is']) {
    if (calledOff.signal.aborted) return show('idle');
    if (error instanceof OfferOver) {
      endedAt = error.endedAt;
      // The Mac that signs may be off. This app is then as new as anybody knows.
      const isOwn = Number(error.build) <= Number(build);
      return show(isOwn && kept.checkedAt !== null ? 'none' : 'unoffered');
    }
    why = error instanceof UpdateFailed ? error.why : 'unknown';
    if (why === 'offline') {
      // Away from the store is no fault. Only somebody who asked hears of it.
      if (!byHand) return show(before);
    } else refusals += 1;
    console.warn(`[updates] Failed: ${step}, ${why}`);
    show('failed');
  }

  async function run(byHand: boolean, accepted = false): Promise<void> {
    if (isBusy || isLeaving || (!byHand && now() < due)) return;
    isBusy = true;
    const before = is === 'none' || is === 'ready' ? is : 'idle';
    const last = { offer, slot };
    calledOff = new AbortController();
    offer = slot = null;
    try {
      await look(accepted);
    } catch (error) {
      failed(error, byHand, before);
      if (is === 'ready') ({ offer, slot } = last);
    } finally {
      isBusy = false;
      progress = null;
      due = now() + Math.max(HOUR, waitAfter(refusals));
      changed();
    }
  }

  const driver: UpdateDriver = {
    read() {
      const ended = is === 'ready' || is === 'available' ? isOver() : false;
      const hasFailed = is === 'failed';
      const end = ended ? offer?.expires : endedAt;
      const copies = host.copies?.();
      return {
        is: isLeaving ? 'installing' : ended ? 'unoffered' : is,
        progress: is === 'loading' ? progress : null,
        ...((ended || is === 'unoffered') && end && { offerEndedAt: end }),
        ...(copies && { copies }),
        current: build,
        available: offer && !ended ? offer.build : null,
        failed: hasFailed ? step : null,
        why: hasFailed ? why : null,
        canRetry: hasFailed && why !== 'skipped',
        checkedAt: kept.checkedAt,
        auto: kept.auto,
        when: 'ask',
        modes: ['ask'],
        enrollment: null,
      };
    },
    prefer({ auto }) {
      if (isLeaving) throw new Error('The app is about to end');
      save({ ...kept, auto });
      if (!auto) calledOff.abort();
      due = 0;
      if (auto) void run(false);
    },
    check: () => void run(true),
    retry: () => void run(true),
    accept(version) {
      if (is === 'available' && offer?.build === version) void run(true, true);
    },
    async install() {
      if (is !== 'ready' || !offer || !slot || isBusy || isLeaving)
        return false;
      const wanted = offer;
      isLeaving = true;
      changed();
      try {
        const place = await lastLook({
          ...{ root, name, offer: wanted, seen, installed: build, now },
          assess: host.assess,
        });
        const leaves = await host.leave(place, wanted);
        isLeaving = leaves;
        return leaves;
      } catch (error) {
        isLeaving = false;
        step = 'install';
        offer = slot = null;
        failed(error, true, 'idle');
        return false;
      } finally {
        changed();
      }
    },
  };
  return {
    driver,
    /** By the clock. It waits longer after each refusal. */
    tick: () => run(false),
  };
}
