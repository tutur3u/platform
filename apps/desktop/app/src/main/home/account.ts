import type { InTurn } from '../account-turns.ts';
import {
  readAccountAt,
  readAllTasks,
  readFinishedTasks,
  readOpenTasks,
  Refused,
  type Web,
  type WebFor,
} from '../account-web.ts';
import { PROFILE_AT } from '../profile/website.ts';
import type { For, HomeSource } from './home.ts';
import { readChats, readEvents, readFinished, readTasks } from './read.ts';

/** A website that doesn't know the limit yet sends all of them. */
const CHATS_AT = '/api/v1/ai/chats?limit=5';

/**
 * Reads each widget for the person who is signed in. An
 * answer that may bring the next sign-in is never cut off, or that would be
 * lost. If it comes too late, whoever asked drops it.
 */
export function homeSource(webFor: WebFor, inTurn: InTurn): HomeSource {
  async function asked<Answer>(
    { person, isCurrent, mayRenew, stop }: For,
    run: (web: Web, stop?: AbortSignal) => Promise<Answer>
  ): Promise<Answer> {
    const done = await inTurn(isCurrent, async (now) =>
      now === person
        ? run(webFor(person, isCurrent, mayRenew), mayRenew ? undefined : stop)
        : null
    );
    // Null also if somebody else is signed in by now.
    if (done?.person !== person) throw new Error('Not for this person');
    return done.answer;
  }

  /**
   * Tasks doesn't renew the sign-in, the main website does. So a no is no
   * sign-out: the main website is asked once, and Tasks once more. Only for
   * somebody who wants to see Home now.
   */
  async function renewed<Answer>(
    web: Web,
    mayRenew: boolean,
    read: () => Promise<Answer>
  ): Promise<Answer> {
    try {
      return await read();
    } catch (error) {
      const isOver = error instanceof Refused && error.status === 401;
      if (!isOver || !mayRenew) throw error;
      await readAccountAt(web, PROFILE_AT);
      return read();
    }
  }

  /** The events from the beginning of today, for this many days. */
  const eventsFor = (days: number, ask: For) =>
    asked(ask, async (web, stop) => {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(end.getDate() + days);
      const range = new URLSearchParams({
        start_at: start.toISOString(),
        end_at: end.toISOString(),
      });
      const at = `/api/v1/workspaces/${ask.library.id}` as const;
      const path = `${at}/calendar/events?${range}` as const;
      return readEvents(await readAccountAt(web, path, stop));
    });

  return {
    events: (ask) => eventsFor(1, ask),
    week: (ask) => eventsFor(7, ask),
    finished: (ask) =>
      asked(ask, async (web, stop) => {
        const { library } = ask;
        const only = library.personal ? null : library.id;
        return readFinished(await readFinishedTasks(web, library, stop), only);
      }),
    chats: (ask) =>
      asked(ask, async (web, stop) =>
        readChats(await readAccountAt(web, CHATS_AT, stop))
      ),
    tasks: {
      list: (ask) =>
        asked(ask, async (web, stop) => {
          const { library, mayRenew } = ask;
          const { value, isLarge } = await renewed(web, mayRenew, () =>
            readOpenTasks(web, library, stop)
          );
          const only = library.personal ? null : library.id;
          return { ...readTasks(value, only), isLarge };
        }),
      all: (ask) =>
        asked(ask, async (web, stop) => {
          const { library } = ask;
          const only = library.personal ? null : library.id;
          return readTasks(await readAllTasks(web, library, stop), only);
        }),
      // Only the website ticks them off, until that has its own review.
      tick: null,
    },
  };
}
