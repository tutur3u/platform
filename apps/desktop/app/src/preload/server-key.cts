import { ipcRenderer } from 'electron';

// The window with the key of an AI server. The page itself has no script.
const done = (answer: { key: string } | 'remove' | null) =>
  ipcRenderer.send('server-key:done', answer);

addEventListener('submit', (event) => {
  event.preventDefault();
  const field = document.querySelector('input');
  if (!event.isTrusted || !field?.checkValidity()) return;
  const key = field.value;
  field.value = '';
  done({ key });
});
addEventListener('click', (event) => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const id = event.target.closest('button')?.id;
  if (id === 'cancel') done(null);
  if (id === 'remove') done('remove');
});
addEventListener('keydown', (event) => {
  if (event.isTrusted && event.key === 'Escape') done(null);
});
