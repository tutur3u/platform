import { ipcRenderer } from 'electron';

type State = {
  left: number;
  bottom: number;
  name: string;
  email: string;
  initials: string;
  /** An address that holds the picture itself. Empty without one. */
  picture: string;
  /** What the number says, and what a screen reader says for it. */
  unread: string;
  unreadLabel: string;
  /** The library that is open, perhaps named by other people. */
  library: string;
  isHere: boolean;
  /** The choices with a mark. */
  checked: string[];
};
/** The only kind of address that may stand in the picture: one that holds it. */
const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
let state: State | null = null;
let isFirst = true;

const all = (from: ParentNode = document) => [
  ...from.querySelectorAll<HTMLButtonElement>('button'),
];
/** The choices beside each other are one line. */
const lineOf = (button: Element | null) => {
  const row = button?.closest('.row');
  return row ? all(row) : all().filter((one) => one === button);
};

function put(selector: string, text: string): HTMLElement | null {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) return null;
  // Never as HTML: people choose their names themselves.
  element.textContent = text;
  element.hidden = text === '';
  return element;
}

function draw(): void {
  const card = document.querySelector('main');
  if (!state || !card) return;
  const { style, dataset } = document.documentElement;
  style.setProperty('--left', `${state.left}px`);
  style.setProperty('--bottom', `${state.bottom}px`);
  dataset.here = state.isHere ? 'yes' : 'no';
  put('.name', state.name);
  put('.email', state.email === state.name ? '' : state.email);
  put('.initials', state.initials);
  put('.place', state.library);
  const none = document.querySelector<HTMLElement>('.none');
  if (none) none.hidden = state.initials !== '';
  const image = document.querySelector('.me img');
  if (PICTURE.test(state.picture)) image?.setAttribute('src', state.picture);
  else image?.removeAttribute('src');
  put('.n', state.unread)?.setAttribute('aria-label', state.unreadLabel);
  for (const one of document.querySelectorAll<HTMLElement>('[aria-checked]'))
    one.ariaChecked = String(state.checked.includes(one.dataset.choice ?? ''));
  card.hidden = false;
  if (isFirst) all()[0]?.focus();
  isFirst = false;
}

addEventListener('click', (event) => {
  const { target } = event;
  if (!(target instanceof Element)) return;
  const button = target.closest('button');
  const choice = button?.dataset.choice;
  if (choice) {
    const { top } = button.getBoundingClientRect();
    ipcRenderer.send('profile:choose', choice, top);
  } else if (!target.closest('main')) ipcRenderer.send('profile:close');
});

/** Where this key leads from here. Undefined: it leads nowhere. */
function nextOf(key: string): HTMLElement | undefined {
  const items = all();
  const line = lineOf(document.activeElement);
  const at = line.indexOf(document.activeElement as HTMLButtonElement);
  const first = items.indexOf(line[0] as HTMLButtonElement);
  /** The choice that holds, in a line of several. */
  const into = (index: number) => {
    const next = lineOf(items.at(index % items.length) ?? null);
    return next.find((one) => one.ariaChecked === 'true') ?? next[0];
  };
  if (key === 'ArrowDown') return into(first + Math.max(line.length, 1));
  if (key === 'ArrowUp') return into(Math.max(first, 0) - 1);
  if (key === 'ArrowRight') return line[at + 1];
  if (key === 'ArrowLeft') return line[at - 1];
  if (key === 'Home') return items[0];
  return key === 'End' ? items.at(-1) : undefined;
}
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    ipcRenderer.send('profile:close', true);
  } else if (/^(Arrow|Home$|End$)/.test(event.key)) {
    event.preventDefault();
    nextOf(event.key)?.focus();
  }
});
addEventListener('pointerover', (event) => {
  // It scrolls nothing away from under the pointer.
  if (event.target instanceof Element)
    event.target.closest('button')?.focus({ preventScroll: true });
});
// A picture that can't be drawn: the first letters of the name are back.
addEventListener(
  'error',
  ({ target }) => {
    if (target instanceof HTMLImageElement) target.removeAttribute('src');
  },
  true
);

ipcRenderer.on('profile:state', (_event, next: State) => {
  state = next;
  draw();
});
addEventListener('DOMContentLoaded', draw);
