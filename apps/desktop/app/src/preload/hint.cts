import { ipcRenderer } from 'electron';

// The name of a button in the sidebar. The page itself has no script.
const tip = () => document.querySelector<HTMLElement>('div');

ipcRenderer.on(
  'hint:show',
  (
    _event,
    turn: number,
    text: string,
    room: { width: number; height: number },
    look: Record<string, string>
  ) => {
    const box = tip();
    if (!box) return;
    for (const [name, value] of Object.entries(look))
      document.documentElement.style.setProperty(name, value);
    // Only ever as text.
    box.textContent = text;
    box.style.maxWidth = `${room.width}px`;
    box.style.maxHeight = `${room.height}px`;
    box.hidden = false;
    // Its size does not depend on the view, which may still have another one.
    const { width, height } = box.getBoundingClientRect();
    ipcRenderer.send('hint:size', turn, Math.ceil(width), Math.ceil(height));
  }
);
ipcRenderer.on('hint:clear', () => {
  const box = tip();
  if (!box) return;
  box.hidden = true;
  box.textContent = '';
});
