import { ipcRenderer } from 'electron';

// The button that opens the folded sidebar. The page itself has no script.
const button = () => document.querySelector('button');
const hint = (isOn: boolean, byKey = false) =>
  ipcRenderer.send('expand:hint', isOn, byKey);

ipcRenderer.on(
  'expand:state',
  (_event, label: string, look: Record<string, string>) => {
    for (const [name, value] of Object.entries(look))
      document.documentElement.style.setProperty(name, value);
    const own = button();
    if (own) own.ariaLabel = label;
  }
);
ipcRenderer.on('expand:focus', () => button()?.focus());

addEventListener('click', (event) => {
  if (!event.isTrusted) return;
  hint(false);
  // A press with the keyboard is a click that no button of the mouse made.
  ipcRenderer.send('expand:press', event.detail === 0);
});
addEventListener('DOMContentLoaded', () => {
  const own = button();
  own?.addEventListener('pointerenter', () => hint(true));
  own?.addEventListener('pointerleave', () => hint(false));
  own?.addEventListener('focus', () => {
    if (own.matches(':focus-visible')) hint(true, true);
  });
  own?.addEventListener('blur', () => hint(false));
});
addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hint(false);
  if (event.key !== 'Tab') return;
  event.preventDefault();
  ipcRenderer.send('expand:leave', event.shiftKey);
});
