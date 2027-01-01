import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { Route } from '../server/router';

/** The person's own yes in the desktop app, in each project. What a separate Lumen kept for itself is no yes here. */
const YES = { running: 'mind.desktop.running', ai: 'mind.desktop.ai' } as const;
/** The app renews its word well before this. */
const MOST_SECONDS = 120;

/**
 * The word of the desktop app that background work may run now. It holds only for a short time and begins without one, so
 * work ends when the app locks, goes offline, or says nothing any more. All projects share it.
 */
export class WorkTurn {
  private until = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly followers = new Set<() => void>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  get open() { return this.now() < this.until; }

  allow(seconds: number) {
    clearTimeout(this.timer);
    const was = this.open;
    this.until = seconds > 0 ? this.now() + seconds * 1_000 : 0;
    if (seconds > 0) {
      this.timer = setTimeout(() => { this.until = 0; this.tell(); }, seconds * 1_000);
      this.timer.unref?.();
    }
    if (was !== this.open) this.tell();
  }

  /** Hears each time it opens or ends. */
  follow(follower: () => void) {
    this.followers.add(follower);
    return () => { this.followers.delete(follower); };
  }

  private tell() { for (const follower of [...this.followers]) follower(); }
}

/** What one project may do by itself in the desktop app. */
export class DesktopWork {
  constructor(private readonly store: Store, private readonly turn: WorkTurn) {}
  get open() { return this.turn.open; }
  get running() { return this.store.getSetting(YES.running) === 'true'; }
  get ai() { return this.store.getSetting(YES.ai) === 'true'; }
  /** Whether a pass may begin now. */
  get goes() { return this.open && this.running; }
  /** Keeps what the person chose. A first yes to models brings along no older one to chats or to questions. */
  chosen<Values extends { running?: boolean; ai?: boolean; aiChats?: boolean; aiQuestions?: boolean }>(values: Values): Values {
    const isNew = values.ai === true && !this.ai;
    for (const part of ['running', 'ai'] as const) if (values[part] !== undefined) this.store.setSetting(YES[part], String(values[part]));
    return isNew ? { ...values, aiChats: values.aiChats ?? false, aiQuestions: values.aiQuestions ?? false } : values;
  }
  follow(follower: () => void) { return this.turn.follow(follower); }
}

export function workTurnRoute(turn: WorkTurn): Route {
  return {
    method: 'POST', path: '/api/desktop/work', bodyLimit: 128,
    handle: ({ body }) => {
      const { seconds, ...more } = body ?? {};
      if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 0 || seconds > MOST_SECONDS || Object.keys(more).length) throw new LumenError('invalid_request');
      turn.allow(seconds);
      return { open: turn.open };
    },
  };
}
