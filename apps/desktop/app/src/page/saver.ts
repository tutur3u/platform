import { watchDraft } from './draft.ts';
import type { Failure } from '../main/this-mac/calls.ts';
import { ask } from './api.ts';
import { button, h, marked } from './dom.ts';
import type { Text } from './text.ts';

type Fields = Record<string, unknown>;
/** Someone who stops typing for this long has their text saved. */
const PAUSE_MS = 1_000;

/** Why something was not saved, with what the person can do about it. */
export function notSaved(
  t: Text,
  why: Failure['why'],
  text: () => string,
  again: () => void
): HTMLElement {
  const [title, body] = {
    keychain: [t.failKey, t.failKeyText],
    'disk-full': [t.failDisk, t.failDiskText],
    full: [t.failFull, t.failFullText],
    'not-allowed': [t.failOther, t.failOtherText],
    changed: [t.failOther, t.failOtherText],
    failed: [t.failOther, t.failOtherText],
  }[why] as [string, string];
  const copy = button(t.copyText, () => void ask('copyText', { text: text() }));
  // macOS remembers a refusal until the app ends, so no second try can work.
  const buttons =
    why === 'keychain'
      ? [copy, button(t.restart, () => void ask('restart'))]
      : [button(t.tryAgain, again, { kind: 'main' }), copy];
  return h(
    'div',
    { class: 'not-saved', role: 'alert' },
    h('p', null, h('strong', null, title), ...marked(body)),
    h('div', null, ...buttons)
  );
}

type SaverOptions = {
  t: Text;
  kind: 'task' | 'event';
  id: string;
  /** Everything the person wrote here, for copying. */
  text(): string;
  saved(): void;
};

/** Saves the changes of one open entry, one after the other. */
export class Saver {
  readonly status = h('span', { class: 'quiet', role: 'status' });
  readonly message = h('div', { hidden: true });
  readonly #options: SaverOptions;
  #waiting: Fields = {};
  #timer: ReturnType<typeof setTimeout> | undefined;
  #last: Promise<boolean> = Promise.resolve(true);
  #failed = false;
  #revision = 0;
  /** Fields whose text is too long. It waits here; the others are saved. */
  readonly #held = new Set<string>();
  /** What the store has taken so far. */
  readonly #saved: Fields = {};

  constructor(options: SaverOptions) {
    this.#options = options;
    this.#show(options.t.saved);
  }

  /** While typing. */
  later(fields: Fields): void {
    this.#revision++;
    Object.assign(this.#waiting, fields);
    this.#show(this.#options.t.saving);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.save(), PAUSE_MS);
  }

  now(fields: Fields): void {
    this.#revision++;
    Object.assign(this.#waiting, fields);
    void this.save();
  }

  /** Whether the text of a field is too long to be sent. */
  hold(name: string, isHeld: boolean): void {
    this.#revision++;
    if (isHeld) this.#held.add(name);
    // The long text itself must not go out now; the shorter one follows.
    else if (this.#held.delete(name)) delete this.#waiting[name];
  }

  /** Gives up what was typed in a field. Only the same edit can be discarded. */
  async drop(
    name: string,
    current: () => boolean,
    restore: (value: unknown) => void
  ): Promise<void> {
    // A shorter text from before may still be on its way to the store.
    await this.#last;
    if (!current()) return;
    this.#held.delete(name);
    delete this.#waiting[name];
    restore(this.#saved[name]);
    void this.save();
  }

  /** Resolves once nothing waits any more. False if it could not be saved. */
  save(): Promise<boolean> {
    clearTimeout(this.#timer);
    this.#last = this.#last.then(() => this.#send());
    return this.#last;
  }

  /**
   * Tries again. Who saw before that it can't be saved may leave anyway, but
   * not from a text that is too long: that one can be shortened or given up.
   */
  async leave(save: () => Promise<boolean>): Promise<boolean> {
    const seen = this.#failed;
    const pending = save();
    const current = watchDraft(
      () => this.#options,
      () => this.#revision
    );
    const done = await pending;
    return current() && (done || (seen && this.#held.size === 0));
  }

  async #send(): Promise<boolean> {
    const { t, kind, id, text, saved } = this.#options;
    const fields: Fields = {};
    const held: Fields = {};
    for (const [name, value] of Object.entries(this.#waiting))
      (this.#held.has(name) ? held : fields)[name] = value;
    if (Object.keys(fields).length === 0) {
      const isDone = Object.keys(held).length === 0;
      this.#show(isDone ? t.saved : t.notSaved);
      this.#failed = false;
      this.message.hidden = true;
      return isDone;
    }
    const current = watchDraft(
      () => this.#options,
      () => this.#revision
    );
    this.#waiting = held;
    const answer = await ask('change', { kind, id, fields });
    if (answer.ok) {
      this.#failed = false;
      this.message.hidden = true;
      Object.assign(this.#saved, fields);
      const isHeld = this.#held.size > 0;
      if (isHeld) this.#show(t.notSaved);
      else if (Object.keys(this.#waiting).length === 0) this.#show(t.saved);
      saved();
      return !isHeld && current();
    }
    // What was typed in the meantime is newer.
    this.#waiting = { ...fields, ...this.#waiting };
    this.#failed = true;
    this.#show(t.notSaved);
    this.message.replaceChildren(
      notSaved(t, answer.why, text, () => void this.save())
    );
    this.message.hidden = false;
    return false;
  }

  #show(text: string): void {
    if (this.status.textContent !== text) this.status.textContent = text;
  }
}
