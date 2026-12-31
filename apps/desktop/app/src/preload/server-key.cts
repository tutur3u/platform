const { ipcRenderer } = require('electron') as typeof import('electron');

// The window for a key. The page itself has no script.
let isDone = false;
const at = (id: string) => document.getElementById(id);
const field = () => document.querySelector('input');

function done(answer: { key: string } | 'remove' | null) {
  if (isDone) return;
  isDone = true;
  const input = field();
  if (input) input.value = '';
  ipcRenderer.send('key:done', answer);
}

/** Says that it is saving. The app closes the window when that has ended. */
function wait() {
  const input = field();
  if (input) {
    input.placeholder = '••••••••••••';
    input.disabled = true;
  }
  for (const button of document.querySelectorAll('button')) {
    button.disabled = true;
    if (button.type === 'submit')
      button.textContent = button.dataset.saving ?? '';
  }
}

function save() {
  const input = field();
  if (!input || isDone) return;
  // A copied key often has a space or a line break at its end.
  input.value = input.value.trim();
  const problem = at('problem');
  if (!input.checkValidity()) {
    input.setAttribute('aria-invalid', 'true');
    if (problem) problem.hidden = false;
    input.focus();
    return;
  }
  const key = input.value;
  done({ key });
  wait();
}

for (const name of [
  ...['copy', 'cut', 'contextmenu'],
  ...['dragstart', 'dragover', 'drop'],
])
  addEventListener(name, (event) => event.preventDefault(), true);
addEventListener('input', () => {
  const button = document.querySelector<HTMLButtonElement>('[type=submit]');
  if (button && !isDone) button.disabled = !field()?.value.trim();
  field()?.removeAttribute('aria-invalid');
  const problem = at('problem');
  if (problem) problem.hidden = true;
});
addEventListener('submit', (event) => {
  event.preventDefault();
  if (event.isTrusted) save();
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
addEventListener('DOMContentLoaded', () => {
  const form = document.querySelector('form');
  if (!form) return;
  // The window is as high as what it says.
  new ResizeObserver(() =>
    ipcRenderer.send('key:size', form.getBoundingClientRect().height)
  ).observe(form);
});
