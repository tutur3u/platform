import { ipcRenderer } from 'electron';
import type { NoticeLook, NoticeState } from '../shared/update-notice.ts';

// The notice of a new version. The page itself has no script.
const element = (selector: string) =>
  document.querySelector<HTMLElement>(selector);
let act: string | null = null;

const say = (target: HTMLElement | null, text: string) => {
  if (!target) return;
  target.hidden = text === '';
  // Writing the same words again would read them out again.
  if (target.textContent !== text) target.textContent = text;
};
/** A button that is only a sign has its words as its name and its tooltip. */
const name = (target: HTMLElement | null, text: string) => {
  if (!target) return;
  target.hidden = text === '';
  if (target.title === text) return;
  target.title = text;
  target.setAttribute('aria-label', text);
};
const measure = () => {
  const main = element('main');
  if (main && !main.hidden)
    ipcRenderer.send('update-notice:height', Math.ceil(main.offsetHeight));
};

function drawBar({ isBusy, share }: NoticeState): void {
  const bar = element('.bar');
  const fill = element('.bar div');
  if (!bar || !fill) return;
  bar.hidden = !isBusy;
  bar.classList.toggle('moving', share === null);
  fill.style.transform = share === null ? '' : `scaleX(${share / 100})`;
  if (share === null) bar.removeAttribute('aria-valuenow');
  else bar.setAttribute('aria-valuenow', `${share}`);
}

ipcRenderer.on(
  'update-notice:state',
  (_event, state: NoticeState, label: string, look: NoticeLook) => {
    const root = document.documentElement;
    root.lang = state.language;
    if (look.calm === null) delete root.dataset.calm;
    else root.dataset.calm = `${look.calm}`;
    for (const [name, value] of Object.entries(look.colours))
      root.style.setProperty(name, value);
    const main = element('main');
    if (!main) return;
    main.hidden = false;
    main.setAttribute('aria-label', label);
    say(element('#title'), state.title);
    say(element('#detail'), state.detail);
    drawBar(state);
    const focused = document.activeElement;
    act = state.main?.act ?? null;
    say(element('#main'), state.main?.label ?? '');
    say(element('#more'), state.more ?? '');
    const footer = element('footer');
    if (footer) footer.hidden = !state.main && !state.more;
    // What only leads somewhere is no button to press for an answer.
    footer?.classList.toggle('link', act === 'news');
    name(element('#later'), state.later ?? '');
    // The keyboard stays in the notice when its button goes away.
    if (focused instanceof HTMLElement && focused.hidden)
      element(':not([hidden]) > button:not([hidden])')?.focus();
    measure();
  }
);

addEventListener('DOMContentLoaded', () => {
  const main = element('main');
  if (main) new ResizeObserver(measure).observe(main);
});
addEventListener('resize', measure);
addEventListener('click', (event) => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const id = event.target.closest('button')?.id;
  if (id === 'later') ipcRenderer.send('update-notice:do', 'later');
  if (id === 'more') ipcRenderer.send('update-notice:do', 'settings');
  if (id === 'main' && act) ipcRenderer.send('update-notice:do', act);
});
addEventListener('keydown', (event) => {
  if (event.isTrusted && event.key === 'Escape')
    ipcRenderer.send('update-notice:leave');
});
