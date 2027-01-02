import { ipcRenderer } from 'electron';
import type { ToolbarState } from '../shared/share-panel.ts';
import type { NoticeLook } from '../shared/update-notice.ts';

// The toolbar at the upper edge while sharing. The page itself has no script.
const button = (act: string) =>
  document.querySelector<HTMLButtonElement>(`[data-act=${act}]`)!;
let width = 0;
function measure(): void {
  const { offsetWidth } = document.querySelector('main')!;
  if (offsetWidth === width) return;
  width = offsetWidth;
  ipcRenderer.send('share-toolbar:width', width);
}

ipcRenderer.on('share-toolbar:text', (_event, text: Record<string, string>) => {
  for (const node of document.querySelectorAll<HTMLElement>('[data-text]'))
    node.textContent = text[node.dataset.text ?? ''] ?? '';
  for (const node of document.querySelectorAll<HTMLElement>('[data-title]'))
    node.title = text[node.dataset.title ?? ''] ?? '';
  document.title = text.shareNow ?? '';
  document.querySelector('main')!.ariaLabel = text.shareNow ?? '';
  measure();
});
ipcRenderer.on('share-toolbar:look', (_event, look: NoticeLook) => {
  for (const [name, value] of Object.entries(look.colours))
    document.documentElement.style.setProperty(name, value);
});
ipcRenderer.on('share-toolbar:say', (_event, words: string) => {
  const node = document.querySelector<HTMLElement>('.say')!;
  node.textContent = words;
  node.hidden = !words;
  measure();
});
ipcRenderer.on('share-toolbar:draw', (_event, state: ToolbarState) => {
  for (const act of ['microphone', 'camera'] as const) {
    const node = button(act);
    node.hidden = !state[act];
    node.toggleAttribute('data-off', Boolean(state[act]?.isOff));
    node.ariaChecked = String(!state[act]?.isOff);
    node.setAttribute('role', 'switch');
  }
  for (const act of ['sound', 'motion'] as const)
    button(act).ariaPressed = String(state[act]);
  button('sound').hidden = !state.offersSound;
  button('change').hidden = !state.canChange;
  measure();
});
addEventListener('click', (event) => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const act = event.target.closest<HTMLElement>('[data-act]')?.dataset.act;
  if (act) ipcRenderer.send('share-toolbar:press', act);
});
