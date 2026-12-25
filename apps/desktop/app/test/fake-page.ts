import type { Answer } from '../src/main/this-mac/calls.ts';
import type { Page } from '../src/page/api.ts';
import { textFor } from '../src/page/text.ts';

const keyboard: { at: FakeElement | null } = { at: null };
/** Whether this has the keyboard. */
export const hasKeyboard = (element: FakeElement) => element === keyboard.at;

/** Stands in for an element, with only what the screens use. */
export class FakeElement extends EventTarget {
  readonly tag: string;
  readonly attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  value = '';
  checked = false;
  hidden = false;
  #text = '';
  scrollTop = 0;
  validity = { badInput: false };
  classList = { add() {}, remove() {}, toggle() {} };
  constructor(tag: string) {
    super();
    this.tag = tag;
  }
  /** Only its own text. As in a page, a new one replaces what is inside. */
  get textContent(): string {
    return this.#text;
  }
  set textContent(text: string) {
    this.replaceChildren();
    this.#text = text;
  }
  get dataset(): Record<string, string | undefined> {
    return { key: this.attributes.get('data-key') };
  }
  get isConnected(): boolean {
    return this === body || (this.parent?.isConnected ?? false);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'hidden') this.hidden = true;
  }
  append(...added: (FakeElement | string)[]): void {
    for (const one of added) {
      if (typeof one === 'string') {
        this.#text += one;
        continue;
      }
      one.remove();
      one.parent = this;
      this.children.push(one);
    }
  }
  remove(): void {
    const { parent } = this;
    // Chromium tells a field that it lost the keyboard when it goes.
    if (parent && keyboard.at && this.contains(keyboard.at)) keyboard.at.blur();
    if (parent) parent.children = parent.children.filter((one) => one !== this);
    this.parent = null;
  }
  replaceChildren(...added: (FakeElement | string)[]): void {
    this.#text = '';
    for (const child of [...this.children]) child.remove();
    this.append(...added);
  }
  replaceWith(other: FakeElement): void {
    const { parent } = this;
    if (!parent) return;
    const at = parent.children.indexOf(this);
    parent.append(other);
    parent.children.splice(at, 1, ...parent.children.splice(-1));
    this.parent = null;
  }
  focus(): void {
    if (keyboard.at === this) return;
    keyboard.at?.blur();
    keyboard.at = this;
  }
  blur(): void {
    if (keyboard.at !== this) return;
    keyboard.at = null;
    this.dispatchEvent(new Event('blur'));
  }
  select(): void {}
  prepend(...added: FakeElement[]): void {
    this.replaceChildren(...added, ...this.children);
  }
  contains(other: FakeElement): boolean {
    return this.all().includes(other);
  }
  /** Knows a tag, `[name]` and `[name="value"]`. */
  querySelectorAll(wanted: string): FakeElement[] {
    const [, name, value] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(wanted) ?? [];
    return this.all().filter((one) => {
      if (!name) return one.tag === wanted;
      const found = one.attributes.get(name);
      return value === undefined ? found !== undefined : found === value;
    });
  }
  querySelector(wanted: string): FakeElement | null {
    return this.querySelectorAll(wanted)[0] ?? null;
  }
  /** Someone presses a key while this has the keyboard. */
  press(key: string): void {
    this.dispatchEvent(Object.assign(new Event('keydown'), { key }));
  }
  /** Someone clicks the button with this text. */
  click(text: string): void {
    const found = this.all().find(
      (one) =>
        one.tag === 'button' && one.all().some((part) => part.#text === text)
    );
    if (!found) throw new Error(`No button says "${text}"`);
    // The mouse takes the keyboard along first.
    keyboard.at?.blur();
    found.dispatchEvent(new Event('click'));
  }
  /** Everything it says. */
  said(): string {
    return this.all()
      .map((one) => one.#text)
      .join(' ');
  }
  scrollIntoView(): void {}
  /** The one with this attribute, in the part that is on the page. */
  find(name: string, value: string): FakeElement {
    const found = this.all().find((one) => one.attributes.get(name) === value);
    if (!found) throw new Error(`Nothing has ${name}="${value}"`);
    return found;
  }
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }
  /** Someone clicks a box to tick. */
  tick(on: boolean): void {
    this.checked = on;
    this.dispatchEvent(new Event('change'));
  }
  /** Someone writes here and goes on to the next field. */
  write(value: string): void {
    this.value = value;
    for (const name of ['input', 'change', 'blur'])
      this.dispatchEvent(new Event(name));
  }
}

const body = new FakeElement('body');
/** What the page asked the app, and what it hears. */
export const app = {
  asked: [] as { name: string; value: Record<string, unknown> }[],
  answer: { ok: true, value: null } as Answer,
  /** Other answers, by the name of the call. */
  answers: {} as Record<string, Answer>,
};
Object.assign(globalThis, {
  HTMLElement: FakeElement,
  document: {
    body,
    get activeElement() {
      return keyboard.at;
    },
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_space: string, tag: string) => new FakeElement(tag),
  },
  window: {
    mac: {
      async call(name: string, value: Record<string, unknown>) {
        app.asked.push({ name, value });
        return app.answers[name] ?? app.answer;
      },
    },
  },
});

export const page: Page = {
  t: textFor('en'),
  language: 'en',
  now: () => new Date(),
  go() {},
  open() {},
  newEvent() {},
  showTrash() {},
};
/** Puts a part of a screen on the page. */
export function put(root: HTMLElement): FakeElement {
  const element = root as unknown as FakeElement;
  body.replaceChildren(element);
  return element;
}
