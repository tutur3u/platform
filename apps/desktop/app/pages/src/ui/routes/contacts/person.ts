import { birthdayOf } from '../../../domain/birthday';
import {
  type Contact,
  type ContactFields,
  changes,
  EMPTY,
  fieldsOf,
  isBlank,
  isChanged,
  isSomebody,
  NAMES,
} from './draft';
import { NotDone } from './not-done';

export interface Calls {
  add(id: string, fields: ContactFields): Promise<Contact>;
  change(id: string, fields: Partial<ContactFields>): Promise<Contact>;
}
/** So long after the last key. */
export const PAUSE = 700;

/**
 * One person that is open: what is typed here, and what this Mac has of it. It saves itself, also when somebody else
 * was opened meanwhile.
 */
export class Person {
  /** Tells one from the next. A new one gets it as its ID, so adding it again adds nothing. */
  readonly key = crypto.randomUUID();
  id?: string;
  draft: ContactFields;
  revision = 0;
  failure?: NotDone;
  saving = false;
  /** Counts the birthdays that came from elsewhere, because that field keeps its own words. */
  birthdays = 0;
  /** It is on its way into the trash. */
  going = false;
  #saved: ContactFields;
  /** When the app last changed it. */
  #at?: number;
  /** Went out as new before, and nobody knows whether it was kept, or which time. */
  #isLost = false;
  /** Fields that went out in a change, and nobody knows whether they were kept. */
  readonly #unsure = new Set<keyof ContactFields>();
  #writing?: Promise<void>;
  #timer?: ReturnType<typeof setTimeout>;

  constructor(
    contact: Contact | undefined,
    private readonly calls: Calls,
    private readonly drawAgain: () => void
  ) {
    this.id = contact?.id;
    this.#at = contact?.changed_at;
    this.draft = this.#saved = fieldsOf(contact);
  }

  /** Half a birthday waits until it is whole. One that somebody left alone never does. */
  get isHeld(): boolean {
    const { birthday } = this.draft;
    return (
      birthday !== this.#saved.birthday &&
      birthday !== null &&
      !birthdayOf(birthday)
    );
  }
  #ready(): Partial<ContactFields> {
    const unsure = Object.fromEntries(
      [...this.#unsure].map((name) => [name, this.draft[name]])
    );
    const { birthday, ...others }: Partial<ContactFields> = {
      ...changes(this.#saved, this.draft),
      ...unsure,
    };
    return this.isHeld || birthday === undefined
      ? others
      : { ...others, birthday };
  }
  /** Something could be saved now. */
  get isWaiting() {
    return isSomebody(this.draft) && Object.keys(this.#ready()).length > 0;
  }
  /** Nothing would be lost. */
  get isDone() {
    return (
      !this.#writing &&
      ((!isChanged(this.#saved, this.draft) && this.#unsure.size === 0) ||
        (!this.id && isBlank(this.draft)))
    );
  }
  /** Nothing is known that would keep it from being saved as a whole. */
  get canFinish() {
    return (
      this.isDone || (!this.failure && !this.isHeld && isSomebody(this.draft))
    );
  }

  edit(change: Partial<ContactFields>): void {
    this.revision++;
    this.draft = { ...this.draft, ...change };
    this.failure = undefined;
    this.#later();
    this.drawAgain();
  }
  #later(): void {
    clearTimeout(this.#timer);
    // While one is under way, its end looks again.
    if (!this.#writing && !this.failure && this.isWaiting)
      this.#timer = setTimeout(() => void this.#write(), PAUSE);
  }
  #write(): Promise<void> {
    clearTimeout(this.#timer);
    this.#writing ??= this.#send().finally(() => {
      this.#writing = undefined;
      this.#later();
      this.drawAgain();
    });
    this.drawAgain();
    return this.#writing;
  }
  async #send(): Promise<void> {
    const isNew = !this.id;
    const out = isNew
      ? { ...this.draft, ...(this.isHeld && { birthday: null }) }
      : this.#ready();
    this.saving = true;
    try {
      const contact = this.id
        ? await this.calls.change(this.id, out)
        : await this.calls.add(this.key, out as ContactFields);
      this.id = contact.id;
      // If it was there already, it is what the answer says. What is different here goes out next.
      this.#take(contact, this.#isLost ? fieldsOf(contact) : out);
      this.#isLost = false;
    } catch (error) {
      this.failure = error instanceof NotDone ? error : new NotDone('failed');
      if (this.failure.why === 'unknown' || this.failure.why === 'failed') {
        if (isNew) this.#isLost = true;
        else
          for (const name of Object.keys(out) as (keyof ContactFields)[])
            this.#unsure.add(name);
      }
    } finally {
      this.saving = false;
    }
  }

  /** What is there now. Where somebody types, their words stay; `sent` is what they had typed when it was saved. */
  #take(contact: Contact, sent: Partial<ContactFields> = {}): void {
    const [draft, saved, theirs] = [
      { ...this.draft },
      { ...this.#saved },
      fieldsOf(contact),
    ] as unknown as Record<string, string | null>[];
    for (const name of NAMES) {
      const isSent = Object.hasOwn(sent, name);
      const value = isSent ? sent[name]! : theirs![name]!;
      if (
        !isSent &&
        !this.#unsure.has(name) &&
        draft![name] === saved![name] &&
        draft![name] !== value
      ) {
        draft![name] = value;
        if (name === 'birthday') this.birthdays++;
      }
      saved![name] = value;
    }
    this.draft = draft as unknown as ContactFields;
    this.#saved = saved as unknown as ContactFields;
    this.#at = contact.changed_at;
    this.#unsure.clear();
  }
  /** It changed elsewhere. The answer to a write brings that along by itself. */
  look(contact: Contact): void {
    if (this.#writing || contact.changed_at <= (this.#at ?? 0)) return;
    this.#take(contact);
    // What failed is there after all.
    if (this.isDone) this.failure = undefined;
    this.drawAgain();
  }

  /** Saves all that waits. False when something is left. */
  async flush(again = false): Promise<boolean> {
    if (again) this.failure = undefined;
    for (let turn = 0; turn < 5; turn++) {
      await this.#writing;
      if (this.failure || !this.isWaiting) break;
      await this.#write();
    }
    return this.isDone;
  }
  /** The app may have been locked when it failed, so it goes out once more. What is wrong in itself waits for the person. */
  async again(): Promise<void> {
    // One that the lock cut off may not have said so yet.
    await this.#writing;
    if (this.failure?.why === 'failed' || this.failure?.why === 'unknown')
      await this.flush(true);
  }
  /** Lets go of what is not saved. After a lost answer, a look has to show what is there. */
  async discard(): Promise<void> {
    clearTimeout(this.#timer);
    await this.#writing;
    clearTimeout(this.#timer);
    this.draft = this.id ? this.#saved : EMPTY;
    this.#unsure.clear();
    this.failure = undefined;
    this.birthdays++;
    this.drawAgain();
  }
}
