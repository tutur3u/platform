import { ipcRenderer } from 'electron';

const appOf = (event: Event) =>
  event.target instanceof Element
    ? event.target.closest('button')?.dataset.app
    : undefined;

addEventListener('click', (event) => {
  const app = appOf(event);
  if (app) ipcRenderer.send('bar:open', app);
});
addEventListener('pointerover', (event) =>
  ipcRenderer.send('bar:hover', appOf(event) ?? null)
);
addEventListener('pointerout', () => ipcRenderer.send('bar:hover', null));

type State = {
  active: string | null;
  page: string;
  ink: string;
  waiting: boolean;
  signedIn: boolean;
};
let state: State | null = null;

function draw(): void {
  if (!state) return;
  const { style } = document.documentElement;
  style.setProperty('--page', state.page);
  style.setProperty('--ink', state.ink);
  document.documentElement.dataset.signedIn = state.signedIn ? 'yes' : 'no';
  for (const button of document.querySelectorAll('button')) {
    const active = button.dataset.app === state.active;
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    button.setAttribute('aria-busy', String(active && state.waiting));
  }
}

ipcRenderer.on('bar:state', (_event, next: State) => {
  state = next;
  draw();
});
addEventListener('DOMContentLoaded', draw);
