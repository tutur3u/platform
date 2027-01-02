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
  /** "What's new" has something that nobody has seen here. */
  hasNews: boolean;
  /** Offline mode is on. */
  isOffline: boolean;
};
/** The only kind of address that may stand in the picture: one that holds it. */
const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
let state: State | null = null;
let isFirst = true;

const all = () => [...document.querySelectorAll<HTMLButtonElement>('button')];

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
  const { style } = document.documentElement;
  style.setProperty('--left', `${state.left}px`);
  style.setProperty('--bottom', `${state.bottom}px`);
  put('.name', state.name);
  put('.email', state.email === state.name ? '' : state.email);
  put('.initials', state.initials);
  const none = document.querySelector<HTMLElement>('.none');
  if (none) none.hidden = state.initials !== '';
  const image = document.querySelector('.me img');
  if (PICTURE.test(state.picture)) image?.setAttribute('src', state.picture);
  else image?.removeAttribute('src');
  put('.n', state.unread)?.setAttribute('aria-label', state.unreadLabel);
  const news = document.querySelector<HTMLElement>('.new');
  if (news) news.hidden = !state.hasNews;
  const offline = document.querySelector('[data-choice="offline"]');
  offline?.setAttribute('aria-checked', String(state.isOffline));
  card.hidden = false;
  if (isFirst) all()[0]?.focus();
  isFirst = false;
}

addEventListener('click', (event) => {
  const { target } = event;
  if (!(target instanceof Element)) return;
  const button = target.closest('button');
  const choice = button?.dataset.choice;
  if (choice) ipcRenderer.send('profile:choose', choice);
  else if (!target.closest('main')) ipcRenderer.send('profile:close');
});

/** Where this key leads from here. Undefined: it leads nowhere. */
function nextOf(key: string): HTMLElement | undefined {
  const items = all();
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  if (key === 'ArrowDown') return items[(at + 1) % items.length];
  if (key === 'ArrowUp') return items.at(Math.max(at, 0) - 1);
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
