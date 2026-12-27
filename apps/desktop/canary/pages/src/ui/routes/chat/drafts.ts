import { ApiError } from '../../api';
import { onChange, onClear, onSave } from '../../this-mac';
import { keepUnsent, readUnsent } from './calls';

/** While somebody types, the app gets the text this often. */
const SOON_MS = 300;
/** After a no, for example while the app is locked. */
const AGAIN_MS = 2_000;
/** Something may be typed while the app answers. Then it is sent again, but not for ever. */
const ROUNDS = 5;

export interface Draft {
  /** What stands in the field. */
  readonly text: string;
  /** The app said that it can't save this text. It stays in the field. */
  readonly isUnsaved: boolean;
  /** Older texts couldn't be read, and the app has put them aside. */
  readonly isAside: boolean;
}
interface One extends Draft {
  /** A question on its way, or one of which nobody knows whether Lumen has it. */
  held: string;
  /** Stands for the account whose text this is. Missing until the app has answered. */
  whose?: string;
  /** The number of the last change that the app hasn't confirmed. */
  open?: number;
  /** Whose text it was before the page was cleared. */
  was?: string;
  /**
   * Words the app hadn't confirmed when the page was cleared. They aren't shown
   * until it has said again whose text this is. Whole: they replace what it has.
   */
  away?: { readonly words: string; readonly isWhole: boolean };
}
const EMPTY: One = { text: '', held: '', isUnsaved: false, isAside: false };
const joined = (above: string, below: string) => {
  if (!above || !below) return above || below;
  if (above.trim() === below.trim() || below.startsWith(`${above}\n\n`))
    return below;
  return above.startsWith(`${below}\n\n`) ? above : `${above}\n\n${below}`;
};
/** The words below a question that is on its way. */
const without = (words: string, question: string) => {
  if (!question) return words;
  if (words.trim() === question.trim()) return '';
  return words.startsWith(`${question}\n\n`)
    ? words.slice(question.length + 2)
    : words;
};
/** What the app keeps: also the words of a question that may not have arrived. */
const wordsOf = ({ held, text }: One) => joined(held, text);
const codeOf = (error: unknown) =>
  error instanceof ApiError ? error.code : '';

/**
 * Text that wasn't sent, by chat. The empty name is the new chat. This page is closed when another app opens, so the main
 * process has each text, but only in memory: it's gone with the account and the app. It counts as kept once the main process has said so.
 */
export function makeDrafts(soon = SOON_MS, again = AGAIN_MS) {
  const all = new Map<string, One>();
  const listeners = new Set<() => void>();
  let changes = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending: Promise<boolean> | undefined;
  let hasBegun = false;
  /** The chat that is open. */
  let shown: string | undefined;
  /** Only the newest look at a chat tries again. */
  let looks = 0;
  let clears = 0;
  /** Stands for the account of now, as far as this page knows. */
  let current: string | undefined;
  /** The number of account changes that the app gave with it. */
  let accounts: number | undefined;
  /** Goes up when this page learns that somebody else is there. */
  let people = 0;

  const at = (chat = '') => all.get(chat) ?? EMPTY;
  const tell = () => {
    for (const run of listeners) run();
  };
  const set = (chat: string, change: Partial<One>) => {
    all.set(chat, { ...at(chat), ...change });
    tell();
  };
  const isOpen = () => [...all.values()].some(({ open }) => open !== undefined);
  const later = (ms: number) => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void send();
    }, ms);
  };

  /** The app's answer about one chat. What was typed before it came stays below. */
  async function ask(chat: string): Promise<void> {
    const turn = clears;
    const answer = await readUnsent(chat || null);
    const { text, whose, aside, isSaved } = answer;
    // Cleared meanwhile, so this answer is too old to be shown.
    if (turn !== clears) return;
    if (accounts !== undefined && answer.accounts < accounts) return;
    const isOther =
      answer.accounts !== (accounts ?? answer.since) ||
      (current !== undefined && current !== whose);
    accounts = answer.accounts;
    current = whose;
    if (isOther) {
      people += 1;
      // No typing or pending question crosses an account boundary, including
      // when the first read was delayed, failed or arrived after a switch back.
      all.clear();
      tell();
    }
    const now = at(chat);
    if (now.whose === whose) {
      if (now.open === undefined && now.isUnsaved === isSaved)
        set(chat, { isUnsaved: !isSaved });
      return;
    }
    // Somebody else is signed in now. A text of the other account isn't theirs.
    const before = now.whose ?? now.was;
    if (before !== undefined && before !== whose) all.clear();
    const mine = at(chat);
    const { away } = mine;
    const older = away?.isWhole ? away.words : joined(text, away?.words ?? '');
    const next: One = {
      ...mine,
      whose,
      was: undefined,
      away: undefined,
      text: joined(without(older, mine.held), mine.text),
      isUnsaved: !isSaved,
      isAside: mine.isAside || aside,
    };
    set(chat, {
      ...next,
      open: wordsOf(next) === text ? undefined : (changes += 1),
    });
  }

  /**
   * The person can't see this page now, so no text stays in it that the app has.
   * What it hasn't confirmed waits out of sight, and a question on its way is
   * part of the chat.
   */
  function clear(): void {
    clears += 1;
    for (const [chat, one] of [...all]) {
      const { away, held, open } = one;
      const isWhole = one.whose !== undefined || (away?.isWhole ?? false);
      if (open === undefined && !held) {
        all.delete(chat);
        continue;
      }
      const words = away ? joined(away.words, one.text) : wordsOf(one);
      all.set(chat, {
        ...EMPTY,
        held,
        open,
        was: one.whose ?? one.was,
        away: open === undefined ? undefined : { words, isWhole },
      });
    }
    tell();
  }

  async function sendOne(chat: string): Promise<boolean | 'unsaved'> {
    const turn = clears;
    const person = people;
    try {
      if (at(chat).whose === undefined) await ask(chat);
      if (turn !== clears) return false;
      const { whose, open } = at(chat);
      if (open === undefined || whose === undefined) return true;
      const isSaved = await keepUnsent(chat || null, wordsOf(at(chat)), whose);
      // A late acknowledgement only describes this particular edit.
      if (turn === clears && at(chat).open === open) {
        if (!isSaved) {
          set(chat, { isUnsaved: true });
          return 'unsaved';
        }
        set(chat, { open: undefined, away: undefined, isUnsaved: false });
      }
      return true;
    } catch (error) {
      if (turn !== clears || person !== people) return false;
      const code = codeOf(error);
      // Everything here was typed for an account that the app doesn't know any more, such as after "Delete all".
      if (code === 'other_account') {
        people += 1;
        all.clear();
        tell();
      } else set(chat, { isUnsaved: true });
      return false;
    }
  }
  async function sendAll(): Promise<boolean> {
    for (let round = 0; isOpen() && round < ROUNDS; round += 1) {
      const chats = [...all]
        .filter(([, { open }]) => open !== undefined)
        .map(([chat]) => chat);
      const kept = await Promise.all(chats.map(sendOne));
      // Retry a refused local save on edit or close, never on a timer.
      if (kept.includes('unsaved')) return false;
      if (kept.includes(false) && isOpen()) {
        later(again);
        return false;
      }
    }
    return !isOpen();
  }
  /** True once the app has everything that stands here. */
  async function send(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    // What was typed since the last one began needs another one.
    await sending;
    sending = sendAll().finally(() => {
      sending = undefined;
    });
    return sending;
  }

  /** Another account may be there. Only the chat that is looked at is asked for again, and the others when they are opened. */
  async function look(chat: string): Promise<void> {
    looks += 1;
    const mine = looks;
    const isWanted = () =>
      mine === looks && shown === chat && at(chat).whose === undefined;
    do {
      try {
        return await ask(chat);
      } catch (error) {
        if (codeOf(error) === 'not_with_samples') return;
        await new Promise((resolve) => setTimeout(resolve, again));
      }
    } while (isWanted());
  }

  return {
    subscribe(run: () => void) {
      listeners.add(run);
      return () => {
        listeners.delete(run);
      };
    },
    of: (chat = ''): Draft => at(chat),
    send,
    /** Another number: somebody else is there now. */
    person: () => people,
    /** This chat is open now. Writing can begin at once, and an older text comes above it. */
    show(chat = '') {
      if (!hasBegun) {
        hasBegun = true;
        onSave(send);
        let saving: Promise<Awaited<ReturnType<typeof sendOne>>[]> | undefined;
        onClear((reason) => {
          // Only a change of account may flush known edits. A lock never does.
          saving =
            reason === 'account'
              ? Promise.all(
                  [...all]
                    .filter(([, one]) => one.open !== undefined && one.whose)
                    .map(([chat]) => sendOne(chat))
                )
              : undefined;
          // Search, rename and undo history cannot wait for a draft read.
          if (reason === 'account') people += 1;
          clear();
        });
        onChange(() => {
          // A change of appearance or pins leaves the field and cursor alone.
          if (shown === undefined) return;
          const turn = clears;
          void Promise.resolve(saving).then(() => {
            if (turn === clears && shown !== undefined) void look(shown);
          });
        });
      }
      shown = chat;
      void look(chat);
      return () => {
        if (shown === chat) shown = undefined;
      };
    },
    write(chat = '', text = '') {
      set(chat, { text, open: (changes += 1) });
      later(soon);
    },
    /**
     * A question is on its way. The field is empty, but the app keeps the words until Lumen has taken them: this page may
     * close before. `person` is who was there when it was asked. The next one gets nothing of it.
     */
    hold(chat = '', question = '', person = people) {
      if (person !== people) return;
      set(chat, { text: '', held: question, open: (changes += 1) });
      later(0);
    },
    /** The question was taken, or its answer is there. What stands in the field now counts again. */
    release(chat = '', person = people) {
      if (person !== people) return;
      const { away, held } = at(chat);
      if (!held) return;
      set(chat, {
        held: '',
        away: away && { ...away, words: without(away.words, held) },
        open: (changes += 1),
      });
      later(0);
    },
    /** Restore a refused question only where it was held. */
    putBack(chat = '', question = '', person = people) {
      if (person !== people || at(chat).held !== question) return;
      const { away, was, text } = at(chat);
      if (away || was !== undefined) {
        // While locked or rechecking the account, keep it out of the field.
        set(chat, {
          held: '',
          away: {
            words: joined(question, away?.words ?? ''),
            isWhole: away?.isWhole ?? false,
          },
          open: (changes += 1),
        });
      } else {
        set(chat, {
          held: '',
          text: joined(question, text),
          open: (changes += 1),
        });
      }
      later(0);
    },
    /** The chat is deleted, and the app has taken its text away already. */
    forget(chat: string) {
      all.delete(chat);
      for (const run of listeners) run();
    },
  };
}
export const drafts = makeDrafts();
