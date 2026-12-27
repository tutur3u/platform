const { ipcRenderer } = require('electron') as typeof import('electron');

let finished = false;
function finish(submit: boolean) {
  if (finished) return;
  const field = document.querySelector('input');
  if (submit && !field?.checkValidity()) return;
  finished = true;
  const key = submit ? field?.value : null;
  if (field) field.value = '';
  ipcRenderer.send('val-key:done', key);
}

for (const name of [
  'copy',
  'cut',
  'dragstart',
  'dragover',
  'drop',
  'contextmenu',
]) {
  addEventListener(name, (event) => event.preventDefault(), true);
}
addEventListener('submit', (event) => {
  event.preventDefault();
  if (event.isTrusted) finish(true);
});
addEventListener('click', (event) => {
  if (event.isTrusted && event.target === document.getElementById('cancel'))
    finish(false);
});
addEventListener('keydown', (event) => {
  if (event.isTrusted && event.key === 'Escape') finish(false);
});
