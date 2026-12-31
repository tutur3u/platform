import type { Answer } from '../src/main/this-mac/calls.ts';
import type { Page } from '../src/page/api.ts';
import { textFor } from '../src/page/text.ts';
import { type LocalChoices, USUAL_LOCAL } from '../src/shared/choices/calls.ts';
import type { SideList } from '../src/shared/side/list.ts';

/** Stands in for an element, with only what the screens use. */
export class FakeElement extends EventTarget {
  readonly tag: string;
  readonly attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  value = '';
  checked = false;
  hidden = false;
  textContent = '';
  validity = { badInput: false };
  classList = { add() {}, remove() {}, toggle() {} };
  scrollTop = 0;
  constructor(tag: string) {
    super();
    this.tag = tag;
  }
  get isConnected(): boolean {
    return this === body || (this.parent?.isConnected ?? false);
  }
  get dataset(): Record<string, string> {
    return Object.fromEntries(
      [...this.attributes]
        .filter(([name]) => name.startsWith('data-'))
        .map(([name, value]) => [name.slice(5), value])
    );
  }
  /** The first one of this kind below it. */
  querySelector(tag: string): FakeElement | null {
    return (
      this.children
        .flatMap((child) => child.all())
        .find((one) => one.tag === tag) ?? null
    );
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'hidden') this.hidden = true;
  }
  append(...added: (FakeElement | string)[]): void {
    for (const one of added) {
      if (typeof one === 'string') {
        this.textContent += one;
        continue;
      }
      one.remove();
      one.parent = this;
      this.children.push(one);
    }
  }
  remove(): void {
    const { parent } = this;
    if (parent) parent.children = parent.children.filter((one) => one !== this);
    this.parent = null;
  }
  replaceChildren(...added: (FakeElement | string)[]): void {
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
  toggleAttribute(name: string, isOn: boolean): void {
    if (isOn) this.attributes.set(name, '');
    else this.attributes.delete(name);
  }
  getBoundingClientRect(): void {}
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  click(): void {
    this.dispatchEvent(new Event('click'));
  }
  showModal(): void {}
  focus(): void {}
  blur(): void {}
  select(): void {}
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
  /** For the calls that need one of their own. */
  answers: {} as Record<string, Answer | Promise<Answer>>,
  lists: [] as SideList[],
  choices: USUAL_LOCAL as LocalChoices,
};
Object.assign(globalThis, {
  HTMLElement: FakeElement,
  document: {
    body,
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
  choices: () => app.choices,
  go() {},
  open() {},
  newEvent() {},
  showTrash() {},
  showList() {},
  side: (list) => void app.lists.push(list),
};
/** Puts a part of a screen on the page. */
export function put(root: HTMLElement): FakeElement {
  const element = root as unknown as FakeElement;
  body.replaceChildren(element);
  return element;
}
