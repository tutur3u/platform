import type { Page } from '../pages/bridge.ts';
import type { Call } from './call.ts';
import { Failed } from './engine.ts';
import { Reader, type Times } from './reader.ts';
import type { ValRuns } from './val-runs.ts';

/** Answers that are read at once, and ended ones that stay for a late page. */
const READERS = 4;
const KEPT = 8;

/** Which answers the pages of the app are reading now. */
export function createReaders(val: ValRuns, times?: Times) {
  let readers: Reader[] = [];

  const read = (
    reader: Reader,
    body: ReadableStream<Uint8Array> | null,
    finished?: () => void
  ) => {
    // A page reads an answer once, so an earlier reader of it goes.
    readers = readers.filter(
      (one) => one.page !== reader.page || one.run !== reader.run
    );
    readers.push(reader);
    const over = readers.filter(({ isOpen }) => !isOpen).slice(0, -KEPT);
    readers = readers.filter((one) => !over.includes(one));
    void reader.read(body, finished);
  };
  return {
    read,
    /** Throws when a page can't read one more, or Val still answers this chat. */
    hasRoom(call: Call, chat: string) {
      const isFull = readers.filter(({ isOpen }) => isOpen).length >= READERS;
      if (isFull || val.isWriting(call.project, chat)) throw new Failed('busy');
    },
    /** Reads an answer of Val, which the app itself writes. */
    followVal({ page, project }: Call, chat: string, run: string) {
      const body = val.follow(project, chat, run);
      read(new Reader({ chat, run, page }, times), body);
      return { run };
    },
    isRead: (page: Page, run: string) =>
      readers.some((one) => one.page === page && one.run === run && one.isOpen),
    mine(page: Page, run: string, chat?: string) {
      const found = readers.find(
        (one) =>
          one.page === page && one.run === run && (!chat || one.chat === chat)
      );
      if (!found) throw new Failed('not_found');
      return found;
    },
    /** The ended ones of this chat were seen. */
    seen(chat: string) {
      readers = readers.filter((one) => one.chat !== chat || one.isOpen);
    },
    deleted(chat: string) {
      for (const one of readers) if (one.chat === chat) one.leave();
      readers = readers.filter((one) => one.chat !== chat);
    },
    /** A page that is gone reads nothing more. The answer itself goes on. */
    sweep() {
      for (const one of readers) if (!one.page.isCurrent()) one.leave();
      readers = readers.filter(({ page }) => page.isCurrent());
    },
  };
}
