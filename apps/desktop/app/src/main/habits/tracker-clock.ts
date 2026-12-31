import { readdirSync } from 'node:fs';
import { app, Notification, powerMonitor } from 'electron';
import { remaining, type Pomodoro } from '../../shared/pomodoro.ts';
import { appLanguage } from '../language.ts';
import { isLocked, lockTurn, onLockNews } from '../lock/state.ts';
import type { Chosen } from '../chosen-place.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { PlaceInWindow } from './table.ts';
import type { PhaseEvent, Watch } from './tracker-commands.ts';

export function phaseMessage(plan: Pomodoro, event: PhaseEvent, vi: boolean) {
  const phase = vi
    ? { focus: 'Tập trung', short: 'Nghỉ ngắn', long: 'Nghỉ dài' }
    : { focus: 'Focus', short: 'Short break', long: 'Long break' };
  const action = vi
    ? {
        begin: 'Đã bắt đầu',
        finished: 'Tiếp theo',
        pause: 'Đã tạm dừng',
        resume: 'Đã tiếp tục',
        reset: 'Đã đặt lại',
        skip: 'Tiếp theo',
      }
    : {
        begin: 'Started',
        finished: 'Up next',
        pause: 'Paused',
        resume: 'Resumed',
        reset: 'Reset',
        skip: 'Up next',
      };
  return action[event] + ' · ' + phase[plan.phase];
}

/**
 * Without a window only the alarm asks, for the place that was open. Somebody
 * without an account has never chosen one. Their time is on this Mac anyway.
 */
export const windowOr = (
  window: PlaceInWindow | null,
  chosen: { readonly now: Chosen | null } | undefined
): PlaceInWindow => window ?? { place: () => chosen?.now ?? 'account' };

/** For the place that is not open: what is over, and nothing about whose it is. */
export function elsewhereMessage(plan: Pomodoro, vi: boolean) {
  const wasBreak = plan.phase === 'focus';
  if (vi) return wasBreak ? 'Đã hết giờ nghỉ' : 'Đã hết giờ tập trung';
  return wasBreak ? 'Break time is over' : 'Focus time is over';
}

/** The timer of the place that is open, and that of the other one. */
const LOOKS = ['timer.read', 'timer.other'] as const;
type Look = (typeof LOOKS)[number];
type Slot = {
  alarm?: ReturnType<typeof setTimeout>;
  notice?: Notification;
};

/** The alarms are in the main process. Only the serialized writer advances time.
 * Local notification content includes no account, note or history. */
export function trackerClock(folder: string, changed: () => void) {
  /** Without a file of Track there is no timer, and no key is used to look. */
  function isUsed() {
    try {
      return readdirSync(folder).some((name) => name.startsWith('pomodoro-'));
    } catch {
      return false;
    }
  }
  let table: OwnTable | undefined;
  const slots: Record<Look, Slot> = { 'timer.read': {}, 'timer.other': {} };
  let generation = 0;
  let closed = false;
  function clear() {
    generation++;
    for (const slot of Object.values(slots)) {
      clearTimeout(slot.alarm);
      slot.notice?.close();
      slot.notice = undefined;
    }
  }
  /**
   * A failed look is tried again, but not for ever. The first time soon: the
   * window may not have known yet whose time it is.
   */
  function check(look: Look, tries = 5) {
    if (closed || !table || isLocked() || !isUsed()) return;
    const current = generation;
    const turn = lockTurn();
    const valid = () =>
      !closed && !isLocked() && generation === current && turn === lockTurn();
    // Internal wakeups use the same account, Dev storage and lock gates as a read.
    void Promise.resolve(
      table.run(look, {}, valid, { project: null, isCurrent: valid })
    )
      .catch(() => ({ ok: false }))
      .then(({ ok }) => {
        if (ok || !valid() || tries <= 1) return;
        clearTimeout(slots[look].alarm);
        const wait = tries === 5 ? 5_000 : 60_000;
        slots[look].alarm = setTimeout(() => check(look, tries - 1), wait);
      });
  }
  function refresh() {
    clear();
    for (const look of LOOKS) check(look);
  }
  const watch: Watch = (plan, event, isElsewhere = false) => {
    if (closed || isLocked()) return;
    const look = isElsewhere ? 'timer.other' : 'timer.read';
    const slot = slots[look];
    clearTimeout(slot.alarm);
    if (plan.run?.since) {
      const wait = remaining(plan, Date.now()) + 50;
      slot.alarm = setTimeout(() => check(look), wait);
    }
    // Of the other place only the end of a block is told.
    if (!event || (isElsewhere && event !== 'finished')) return;
    const vi = appLanguage() === 'vi';
    try {
      if (Notification.isSupported()) {
        slot.notice?.close();
        slot.notice = new Notification({
          title: 'Tuturuuu · Pomodoro',
          body: isElsewhere
            ? elsewhereMessage(plan, vi)
            : phaseMessage(plan, event, vi),
        });
        slot.notice.show();
      }
    } catch {
      // A notification refusal must never turn a committed operation into a failure.
    }
    changed();
  };
  const off = onLockNews(refresh);
  powerMonitor.on('resume', refresh);
  app.once('will-quit', () => {
    closed = true;
    clear();
    off();
    powerMonitor.off('resume', refresh);
  });
  return {
    watch,
    clear,
    refresh,
    /** Asks nothing yet. The app may still have to lock itself. */
    attach(next: OwnTable) {
      table = next;
    },
  };
}
