import { randomUUID } from 'node:crypto';
import { exactly, list, orNull, words, type Check } from '../pages/check.ts';
import type { RestartFile } from './restart.ts';
import { Failed } from './engine.ts';

/** Longer than a question may be, so that a text which is too long stays too. */
export const UNSENT = 100_000;
const MOST = 100;
const MOST_LETTERS = 2_000_000;

type Place = {
  /** The account, or empty for nobody. */
  person: string;
  project: string;
  /** Null is the chat that begins with its first question. */
  chat: string | null;
};
type Entry = Place & { text: string };
const id = words(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const entries = list(
  exactly({
    person: words(512),
    project: id,
    chat: orNull(id),
    text: words(UNSENT),
  }) as Check<Entry>,
  MOST
);
export type Unsent = {
  text: string;
  /** Stands for the account. It means nothing outside this run of the app. */
  whose: string;
  /** Texts from before couldn't be read and were put aside. Said once. */
  aside: boolean;
  /** False if the app can't keep it as it should. */
  isSaved: boolean;
  /** How often the account has changed until now, in this run of the app. */
  accounts: number;
};

/**
 * `account`: of the one that is signed in, and maybe others too. `nobody`: typed
 * without an account, and there is none now. `other`: only of somebody else, such
 * as from before a sign-in. `unsure`: nobody can tell who is here.
 */
export type Whose = 'none' | 'account' | 'nobody' | 'other' | 'unsure';

export type KeptHost = {
  /** Omitted in production. Only a trusted main process may supply it. */
  restart?: RestartFile;
  /** The account now. Null for nobody, undefined while nobody can tell. */
  person(): string | null | undefined;
  /** False while the app is locked. */
  isOpen(): boolean;
};

const deletedKey = (project: string, chat: string) =>
  JSON.stringify([project, chat]);
const keyOf = ({ person, project, chat }: Place) =>
  JSON.stringify([person, project, chat]);

/**
 * What somebody typed in Chat and has not sent, for each account and chat of
 * its own. Its page closes when another app opens or the planner changes, so
 * the text stays here: in memory by default, with an optional protected restart file.
 */
export class KeptText {
  readonly #host: KeptHost;
  readonly #texts = new Map<string, Entry>();
  readonly #people = new Map<string, string>();
  readonly #marks = new Map<string, string>();
  /** Chats that were deleted. A late text for one is not kept. */
  readonly #gone = new Set<string>();
  /** The last account that was certain. Undefined until there was one. */
  #last: string | null | undefined;
  #accounts = 0;
  get hasUnsent(): boolean {
    return this.#texts.size !== 0;
  }
  /** Whose they are, seen from whoever is here now. */
  get whoseUnsent(): Whose {
    if (this.#texts.size === 0) return 'none';
    const person = this.person();
    if (person === undefined) return 'unsure';
    const all = [...this.#texts.values()];
    if (!all.some((one) => one.person === (person ?? ''))) return 'other';
    return person === null ? 'nobody' : 'account';
  }
  #loaded = false;
  #aside = false;
  #saved = true;
  #blocked = false;

  // Synchronous with the account fence and the last save before window close.
  // Validate the whole snapshot before publishing even one entry.
  #restore(person: string | null): void {
    const file = this.#host.restart;
    if (!file || this.#loaded || !this.#host.isOpen()) return;
    this.#loaded = true;
    try {
      const raw = file.read();
      if (raw === undefined) return;
      const found = new Map<string, Entry>();
      let letters = 0;
      let changed = false;
      for (const one of entries(JSON.parse(raw))) {
        const key = keyOf(one);
        letters += one.text.length;
        if (!one.text || letters > MOST_LETTERS || found.has(key))
          throw new Error('Invalid unsent text');
        found.set(key, one);
      }
      for (const [key, one] of found) {
        // A sign-out while locked must still invalidate a returning account.
        if (
          (one.person && (one.person !== person || this.#accounts !== 0)) ||
          (one.chat && this.#gone.has(deletedKey(one.project, one.chat)))
        )
          changed = true;
        else this.#texts.set(key, one);
      }
      if (changed) this.#save();
    } catch {
      this.#retire();
    }
  }

  // A deletion or a logout cannot wait for an unlock. Preserve an unopened
  // snapshot for recovery, but never use it automatically again.
  #invalidateUnopened(): void {
    if (!this.#host.restart || this.#loaded) return;
    this.#loaded = true;
    this.#retire();
  }

  #retire(): void {
    this.#saved = false;
    try {
      this.#host.restart?.aside();
      this.#aside = true;
    } catch {
      // Never overwrite a file that couldn't be put aside.
      this.#blocked = true;
    }
  }

  #save(): boolean {
    const file = this.#host.restart;
    if (!file) return true;
    if (!this.#loaded || this.#blocked) return false;
    if (this.#texts.size && !this.#host.isOpen()) {
      this.#retire();
      return false;
    }
    try {
      file.save(
        this.#texts.size ? JSON.stringify([...this.#texts.values()]) : undefined
      );
      this.#saved = true;
    } catch {
      this.#retire();
    }
    return this.#saved;
  }

  constructor(host: KeptHost) {
    this.#host = host;
  }

  /** Whose texts these are now, or undefined while nobody can tell. */
  person(): string | null | undefined {
    const person = this.#host.person();
    if (person === undefined || person === this.#last) return person;
    if (this.#last !== undefined) this.#accounts += 1;
    this.#last = person;
    return person;
  }
  /** A sign-out invalidates this mark even if the same person returns. */
  actor(): string | undefined {
    const person = this.person();
    return person === undefined ? undefined : this.#markOf(person ?? '');
  }

  /** Another number: somebody else has signed in or out in the meantime. */
  get accounts(): number {
    this.person();
    return this.#accounts;
  }

  /**
   * The account has changed. In memory, a text stays no longer than its account:
   * the one that left finds nothing again, and a late page of it leaves nothing.
   * What was typed without an account stays for whoever has none.
   */
  follow(): void {
    const person = this.person();
    if (person === undefined) return;
    this.#restore(person);
    if (this.#accounts > 0) this.#invalidateUnopened();
    const size = this.#texts.size;
    const isGone = (one: string) => one !== '' && one !== person;
    for (const [key, one] of [...this.#texts])
      if (isGone(one.person)) this.#texts.delete(key);
    if (this.#texts.size !== size) this.#save();
    for (const [one, mark] of [...this.#marks])
      if (isGone(one)) {
        this.#marks.delete(one);
        this.#people.delete(mark);
      }
  }

  /** The text of one chat, for whoever is signed in. */
  async read(project: string, chat: string | null): Promise<Unsent> {
    if (!this.#host.isOpen()) throw new Failed('locked');
    const person = this.person();
    if (person === undefined) throw new Failed('no_account');
    this.#restore(person);
    const aside = this.#aside;
    this.#aside = false;
    const place = { person: person ?? '', project, chat };
    return {
      text: this.#texts.get(keyOf(place))?.text ?? '',
      whose: this.#markOf(place.person),
      aside,
      isSaved: this.#saved,
      accounts: this.#accounts,
    };
  }

  /**
   * From here on the app has the text, also when the page closes. An empty text
   * takes it away.
   */
  async keep(
    whose: string,
    project: string,
    chat: string | null,
    text: string
  ): Promise<boolean> {
    if (!this.#host.isOpen()) throw new Failed('locked');
    // The page may still hold the text of an account that has just left.
    const person = this.#people.get(whose);
    if (person === undefined) throw new Failed('other_account');
    if (this.#host.restart) {
      if (this.person() === undefined) throw new Failed('no_account');
      if (whose !== this.actor()) throw new Failed('other_account');
      this.#restore(person || null);
    }
    if (chat === null || !this.#gone.has(deletedKey(project, chat))) {
      this.#put({ person, project, chat, text });
      return this.#save();
    }
    return true;
  }

  /**
   * The engine has taken a question, so it no longer counts as unsent. What was
   * typed below it stays. The first question of a chat stood in the new one.
   * `actor` is who has asked. Somebody else may be here by now, and the same
   * words of theirs stay.
   */
  taken(
    actor: string | undefined,
    { project, chat }: { project: string; chat: string },
    question: string,
    isFirst: boolean
  ): void {
    if (!actor) return;
    const person = this.#people.get(actor);
    if (person === undefined) return;
    if (this.#host.restart) {
      const now = this.person();
      if (now !== undefined) this.#restore(now);
      this.#invalidateUnopened();
    }
    let changed = false;
    for (const from of isFirst ? [chat, null] : [chat]) {
      const place = { person, project, chat: from };
      const text = this.#texts.get(keyOf(place))?.text;
      if (text === undefined) continue;
      if (text.trim() === question.trim()) this.#put({ ...place, text: '' });
      else if (text.startsWith(`${question}\n\n`))
        this.#put({ ...place, text: text.slice(question.length + 2) });
      else continue;
      changed = true;
    }
    if (changed) this.#save();
  }

  /** The chat is deleted, so its text goes too, whichever account wrote it. */
  async forgetChat(project: string, chat: string): Promise<void> {
    this.#gone.add(deletedKey(project, chat));
    if (this.#host.restart) {
      const person = this.person();
      if (person !== undefined) this.#restore(person);
      this.#invalidateUnopened();
    }
    const size = this.#texts.size;
    for (const [key, one] of [...this.#texts])
      if (one.project === project && one.chat === chat) this.#texts.delete(key);
    if (size !== this.#texts.size) this.#save();
  }

  #markOf(person: string): string {
    const old = this.#marks.get(person);
    if (old) return old;
    const mark = randomUUID();
    this.#marks.set(person, mark);
    this.#people.set(mark, person);
    return mark;
  }

  /** When there is no room, no other text gives way. */
  #put(entry: Entry): void {
    const key = keyOf(entry);
    if (!entry.text) {
      this.#texts.delete(key);
      return;
    }
    const others = [...this.#texts].filter(([one]) => one !== key);
    const letters = others.reduce((sum, [, { text }]) => sum + text.length, 0);
    if (others.length >= MOST || letters + entry.text.length > MOST_LETTERS)
      throw new Failed('unsent_full');
    this.#texts.set(key, entry);
  }
}
