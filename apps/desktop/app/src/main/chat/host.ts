import type { Language } from '../../page/dates.ts';
import type { EngineNow, Page } from '../pages/bridge.ts';
import type { KeptText } from './kept-text.ts';
import type { Preferred } from './preferred.ts';
import type { Times } from './reader.ts';
import type { Question as Asked } from './words.ts';

/**
 * Everything that the Chat page may ask. A page sends a name and values. The
 * path, the method and the headers are made here, and only the fields named in
 * `values.ts` come back. A new name needs a security review.
 */
export type ChatHost = {
  /** Null while Lumen's engine doesn't run. A restart gives another secret. */
  engine(): EngineNow | null;
  canAsk?(): boolean;
  /** Starts it, because somebody opened Chat. */
  start(current?: () => boolean): Promise<boolean>;
  /** Only samples are shown, and nothing of them stays. */
  samples: boolean;
  /** False while the app is locked. */
  isOpen(): boolean;
  /** Whether the app's own files are still what they were. */
  maySend(): boolean | Promise<boolean>;
  /**
   * A question over the window. The first button and Escape are 0. Without a
   * window nobody can answer, so that is 0 as well. The lock closes an open
   * question, and none opens over the lock.
   */
  ask(question: Asked): Promise<number>;
  /** Read for each question, so it is the one of now. */
  readonly language: Language;
  /**
   * The model that the person chose for Chat in Settings, or null for none. An
   * app that has this offers no other one elsewhere by itself.
   */
  preferred?(): Preferred | null;
  /** Text that wasn't sent. */
  kept: KeptText;
  /** For tests: how long silence and a round may take. */
  times?: Times;
};

/** One call of one page. */
export type Call = {
  page: Page;
  /** Who was signed in when it came. */
  actor: string | undefined;
  accounts: number;
  engine: EngineNow;
  project: string;
  /** Throws once the page, the engine or the lock isn't what it was. */
  still(): void;
  /** Something may have reached the engine that changes a thing. */
  sent: boolean;
  signal(): AbortSignal;
};
