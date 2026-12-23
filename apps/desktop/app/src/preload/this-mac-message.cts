import { ipcRenderer } from 'electron';

ipcRenderer.on('this-mac:draw', () =>
  requestAnimationFrame(() => ipcRenderer.send('this-mac:drawn'))
);

// The page has no script. This passes on which of its buttons was clicked.
addEventListener('click', (event) => {
  const button =
    event.isTrusted && event.target instanceof Element
      ? event.target.closest('button')
      : null;
  if (!button?.dataset.do) return;
  const on = [...document.querySelectorAll('input:checked')].map(
    ({ id }) => id
  );
  ipcRenderer.send('this-mac:do', button.dataset.do, on);
});
