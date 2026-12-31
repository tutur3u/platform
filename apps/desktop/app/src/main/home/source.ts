import type { Ticked } from '../../shared/home.ts';
import type { Library } from '../libraries/list.ts';
import type { ChatRow, EventRow, Found, TaskRow } from './read.ts';

/** For whom something is asked. Over: nobody needs the answer any more. */
export type For = {
  person: string;
  library: Library;
  /** Cuts off only what can't renew the sign-in. */
  stop: AbortSignal;
  /** Somebody wants to see Home now. Otherwise the sign-in stays as it is. */
  mayRenew: boolean;
  /** Asked right before anything is sent. */
  isCurrent(): boolean;
};

/** Asks the account. Each throws if there is no answer. */
export type HomeSource = {
  events(ask: For): Promise<Found<EventRow>>;
  /** Those of today and of the six days after it. */
  week(ask: For): Promise<Found<EventRow>>;
  finished(ask: For): Promise<Found<{ at: string }>>;
  chats(ask: For): Promise<Found<ChatRow>>;
  /** Null while only the website shows them. */
  tasks: {
    /** `isLarge`: the account had to send far more than Home needs. */
    list(ask: For): Promise<Found<TaskRow> & { isLarge: boolean }>;
    /** The website's full list. Without tasks due in more than a week. */
    all(ask: For): Promise<Found<TaskRow>>;
    /**
     * Never asked twice: the first one may have worked. Null while only the
     * website ticks them off.
     */
    tick: ((task: TaskRow, ask: For) => Promise<Ticked>) | null;
  } | null;
};

/** What a click on Home leads to. Main builds the address from it. */
export type Target =
  | { what: 'event'; event: EventRow; library: Library }
  | { what: 'task'; task: TaskRow }
  | { what: 'chat' }
  | { what: 'unread'; app: string }
  | { what: 'see'; see: 'calendar' | 'tasks' | 'mira'; library: Library };

export type HomeHost = {
  source: HomeSource;
  changed(scopeChanged?: boolean): void;
  /** False in offline mode, and while the person has chosen this Mac. */
  mayAsk(): boolean;
  /** Home is in front. Otherwise it asks for nothing new by itself. */
  isSeen(): boolean;
  name(): string;
  /** From the one place that knows. Home never asks the account for it. */
  unread(): readonly { app: string; count: number }[] | null;
  clock?: () => number;
};
