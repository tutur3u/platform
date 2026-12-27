import { ipcRenderer } from 'electron';

// All this page can do: ask the app to show the box of macOS. The answer goes
// to the app and never comes here.
addEventListener('click', (event) => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  if (event.target.closest('button')) ipcRenderer.send('lock:ask');
});
