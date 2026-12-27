import type { Kind } from '../main/this-mac/store.ts';
import type { Icon } from './icons.ts';

export const KIND_ICONS = {
  list: 'list',
  task: 'tasks',
  event: 'calendar',
  note: 'file',
  contact: 'people',
} as const satisfies Record<Kind, Icon>;

type Child = Node | string | null | false | undefined;
type Props = Record<string, unknown>;

/**
 * Makes one element. A text is always put in as text, never read as HTML, so
 * nothing a person wrote or imported can become a part of the page.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (typeof value === 'function')
      element.addEventListener(name, value as EventListener);
    else if (name === 'value' || name === 'checked')
      Object.assign(element, { [name]: value });
    else if (value === true) element.setAttribute(name, '');
    else if (value !== false && value !== null && value !== undefined)
      element.setAttribute(name, String(value));
  }
  for (const child of children) if (child) element.append(child);
  return element;
}

export function icon(name: Icon, small = false): SVGElement {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  if (small) svg.setAttribute('class', 'small');
  const use = document.createElementNS(space, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

/** The app's own texts mark what stands out with "*". */
export function marked(text: string): Child[] {
  return text
    .split('*')
    .map((part, at) => (at % 2 === 1 ? h('strong', null, part) : part));
}

export function button(
  text: string,
  click: () => void,
  { kind = '', name, ...more }: { kind?: string; name?: Icon } & Props = {}
): HTMLButtonElement {
  return h(
    'button',
    { type: 'button', class: `button ${kind}`.trim(), click, ...more },
    name && (icon(name, true) as Node),
    text
  );
}

export const iconButton = (
  label: string,
  name: Icon,
  click: () => void,
  more: Props = {}
): HTMLButtonElement =>
  h(
    'button',
    { type: 'button', class: 'icon', 'aria-label': label, click, ...more },
    icon(name)
  );

export type Option = [value: string, text: string];
export function choice(
  options: Option[],
  value: string,
  change: (value: string) => void,
  props: Props = {}
): HTMLSelectElement {
  const select = h(
    'select',
    { class: 'field', change: () => change(select.value), ...props },
    ...options.map(([key, text]) => h('option', { value: key }, text))
  );
  select.value = value;
  return select;
}

/** Enter in a field. Not the one that ends a composed word, as in Telex. */
export const onEnter =
  (run: () => void) =>
  (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    run();
  };

/** Draws a part again; the element that had the keyboard keeps it. */
export function redraw(part: HTMLElement, ...children: Child[]): void {
  const { activeElement } = document;
  const key =
    activeElement instanceof HTMLElement && part.contains(activeElement)
      ? activeElement.dataset.key
      : undefined;
  const top = part.scrollTop;
  part.replaceChildren(
    ...(children.filter((child) => Boolean(child)) as Node[])
  );
  part.scrollTop = top;
  if (key === undefined) return;
  const found = [...part.querySelectorAll<HTMLElement>('[data-key]')].find(
    (element) => element.dataset.key === key
  );
  found?.focus({ preventScroll: true });
}
