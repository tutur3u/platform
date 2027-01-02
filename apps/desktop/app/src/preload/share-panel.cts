import { ipcRenderer } from 'electron';
import type { SharePicture, ShareSwitches } from '../shared/share-panel.ts';
import type { NoticeLook } from '../shared/update-notice.ts';

// The panel where the person chooses what to share. The page has no script.
const one = <T extends Element = HTMLElement>(selector: string): T =>
  document.querySelector<T>(selector)!;
let pictures: SharePicture[] = [];
let chosen = '';

ipcRenderer.on(
  'share-panel:text',
  (
    _event,
    text: Record<string, string>,
    offersSound: boolean,
    now: ShareSwitches
  ) => {
    for (const node of document.querySelectorAll<HTMLElement>('[data-text]'))
      node.textContent = text[node.dataset.text ?? ''] ?? '';
    document.title = text.shareStart ?? '';
    for (const group of document.querySelectorAll<HTMLElement>('[data-kind]'))
      group.ariaLabel = group.previousElementSibling?.textContent ?? '';
    one<HTMLInputElement>('[data-offer=sound] input').checked = now.sound;
    one<HTMLInputElement>('[data-offer=motion] input').checked = now.motion;
    one('[data-offer=sound]').hidden = !offersSound;
  }
);
ipcRenderer.on('share-panel:look', (_event, look: NoticeLook) => {
  for (const [name, value] of Object.entries(look.colours))
    document.documentElement.style.setProperty(name, value);
});

function newCard(id: string): HTMLElement {
  const card = document.createElement('label');
  card.className = 'card';
  card.dataset.id = id;
  const input = document.createElement('input');
  // One group for both kinds, so only one of all can be chosen.
  Object.assign(input, { type: 'radio', name: 'source', value: id });
  const picture = document.createElement('img');
  picture.className = 'picture';
  picture.alt = '';
  const name = document.createElement('span');
  name.className = 'name';
  const icon = document.createElement('img');
  icon.alt = '';
  name.append(icon, document.createElement('span'));
  card.append(input, picture, name);
  return card;
}

/** Changes what is there and moves nothing, so a click hits what it aims at. */
function draw(): void {
  const cards = new Map(
    [...document.querySelectorAll<HTMLElement>('.card')].map((card) => [
      card.dataset.id ?? '',
      card,
    ])
  );
  for (const source of pictures) {
    const group = one(`[data-kind=${source.kind}]`);
    const card = cards.get(source.id) ?? newCard(source.id);
    cards.delete(source.id);
    if (card.parentElement !== group) group.append(card);
    const [picture, icon] = card.querySelectorAll('img');
    const name = card.querySelector('.name span');
    // Without a picture the icon of the app says which one it is.
    if (picture) picture.src = source.picture || source.icon;
    if (icon) {
      icon.hidden = !source.icon;
      if (source.icon && icon.src !== source.icon) icon.src = source.icon;
    }
    if (name) name.textContent = source.name;
    card.title = source.name;
  }
  for (const card of cards.values()) card.remove();
  for (const section of document.querySelectorAll('section'))
    section.hidden = !section.querySelector('.card');
  const source = pictures.find(({ id }) => id === chosen);
  if (!source) chosen = '';
  const preview = one<HTMLImageElement>('.preview img');
  if (source) preview.src = source.picture || source.icon;
  preview.hidden = !source;
  one('.preview p').hidden = Boolean(source);
  one<HTMLButtonElement>('[data-press=share]').disabled = !source;
}

function view(name: 'waiting' | 'pictures' | 'late' | 'refused'): void {
  for (const node of document.querySelectorAll<HTMLElement>('[data-view]'))
    node.hidden = node.dataset.view !== name;
}
ipcRenderer.on('share-panel:late', () => view('late'));
ipcRenderer.on(
  'share-panel:pictures',
  (_event, next: SharePicture[] | null) => {
    view(next ? 'pictures' : 'refused');
    pictures = next ?? [];
    draw();
  }
);

const isOn = (offer: string) =>
  one<HTMLInputElement>(`[data-offer=${offer}] input`).checked;
function share(): void {
  if (!chosen) return;
  ipcRenderer.send('share-panel:done', {
    id: chosen,
    sound: isOn('sound'),
    motion: isOn('motion'),
  });
}
addEventListener('change', ({ target }) => {
  if (!(target instanceof HTMLInputElement) || target.type !== 'radio') return;
  chosen = target.value;
  draw();
});
addEventListener('click', (event) => {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const press =
    event.target.closest<HTMLElement>('[data-press]')?.dataset.press;
  if (press === 'share') share();
  if (press === 'cancel') ipcRenderer.send('share-panel:done', null);
  if (press === 'again') {
    view('waiting');
    ipcRenderer.send('share-panel:again');
  }
  if (press === 'settings') ipcRenderer.send('share-panel:settings');
});
addEventListener('keydown', (event) => {
  if (!event.isTrusted || event.isComposing) return;
  if (event.key === 'Escape') ipcRenderer.send('share-panel:done', null);
  // A button answers Return by itself.
  if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement))
    share();
});
