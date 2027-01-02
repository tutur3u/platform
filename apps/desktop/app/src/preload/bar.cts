import { ipcRenderer } from 'electron';
import type {
  SideAction,
  SideEnd,
  SideEvent,
  SideGroup,
  SideList,
  SideRow,
} from '../shared/side/list.ts';
import type { SidebarState as State, SideState } from '../shared/side/state.ts';
const element = (selector: string) =>
  document.querySelector<HTMLElement>(selector);
const isShown = (button: HTMLElement) => button.offsetParent !== null;
const visible = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(isShown);
const placeOf = (one: Element) => one.getBoundingClientRect().toJSON();
const buttonOf = (event: Event) =>
  event.target instanceof Element ? event.target.closest('button') : null;
addEventListener('click', (event) => {
  hideHint();
  const target = buttonOf(event);
  if (target?.classList.contains('side-apps')) {
    togglePicker(target.ariaExpanded !== 'true');
    return;
  }
  const { app, press } = target?.dataset ?? {};
  if (app || press === 'back') togglePicker(false);
  // A press with the keyboard is a click that no button of the mouse made.
  const byKey = event.detail === 0;
  if (app) ipcRenderer.send('bar:open', app);
  else if (press && target)
    ipcRenderer.send('bar:press', press, placeOf(target), byKey);
  const row = target?.closest('[data-profile]');
  if (row) ipcRenderer.send('bar:profile', placeOf(row), byKey);
});
addEventListener('pointerover', (event) => {
  const button = buttonOf(event);
  ipcRenderer.send('bar:hover', button?.dataset.app ?? null);
  // What a mark means is said in words of its own.
  const end = button && (event.target as Element).closest('.side-end');
  showHint((end as HTMLElement | null) ?? button);
});
addEventListener('pointerout', () => ipcRenderer.send('bar:hover', null));
let state: State | null = null;
function drawProfile(row: HTMLElement, { profile }: State): void {
  const { name = '', initials = '', badge = '' } = profile ?? {};
  const { you = '', unread = '' } = row.dataset;
  // Until the name is known, the row still says whose it is.
  const label = name || you;
  const [face, who, count] = row.children;
  // Beside it is a picture of a person, for as long as this is empty.
  if (face?.firstElementChild) face.firstElementChild.textContent = initials;
  if (who) who.textContent = label;
  if (count) count.textContent = badge;
  row.ariaLabel = badge ? `${label}, ${badge} ${unread}` : label;
}
const mark = (press: string, name: string, value: boolean | string) =>
  element(`[data-press=${press}]`)?.setAttribute(`aria-${name}`, String(value));
/** Written only when it changes, so that a screen reader says it once. */
function tell(node: Element | null, text: string) {
  if (node && node.textContent !== text) node.textContent = text;
}
function draw(): void {
  if (!state) return;
  const { active, waiting, look, update } = state;
  const root = document.documentElement;
  root.dataset.update = update?.look ?? 'none';
  mark('update', 'label', update?.label ?? '');
  const isNews = update?.look === 'ready' || update?.look === 'failed';
  tell(element('nav > .said'), isNews ? update.label : '');
  for (const [name, value] of Object.entries(look))
    root.style.setProperty(name, value);
  root.dataset.signedIn = state.signedIn ? 'yes' : 'no';
  root.dataset.library = state.here ? 'mac' : 'online';
  root.dataset.pins = state.pins ?? (state.here ? 'out' : 'in');
  tell(element('span.online'), state.library); // Only ever as text.
  drawPicture('.library img', state.picture);
  root.dataset.saves = state.saves ?? 'nowhere';
  for (const is of ['folded', 'offline', 'outside'] as const)
    root.dataset[is] = state[is] ? 'yes' : 'no';
  if (state.folded) togglePicker(false); // Its button isn't there.
  toOutside(document.activeElement);
  const handle = element('.grip');
  if (handle) {
    handle.setAttribute('aria-valuenow', String(state.width));
    handle.setAttribute('aria-valuemax', String(state.maxWidth));
    handle.hidden = state.maxWidth <= 224;
  }
  hideHint();
  root.dataset.full = state.full ? 'yes' : 'no';
  const apps = visible(':is(.apps, .foot) button[data-app]');
  const open = apps.find(({ dataset }) => dataset.app === active);
  // An app without a place of its own here is one of "All apps". The pages of the person are no app.
  const isOther =
    active !== null && active !== 'user' && active !== 'notifications' && !open;
  for (const button of apps) {
    const isOpen =
      button === open || (isOther && button.dataset.app === 'apps');
    if (isOpen)
      button.setAttribute('aria-current', button === open ? 'page' : 'true');
    else button.removeAttribute('aria-current');
    button.setAttribute('aria-busy', String(isOpen && waiting));
  }
  const row = element('[data-profile]');
  if (row) drawProfile(row, state);
  mark('library', 'busy', state.leaving);
  mark('fold', 'expanded', !state.folded);
}
/** The only kind of address that may stand in the picture: one that holds it. */
const PICTURE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const drawPicture = (selector: string, picture: string) =>
  PICTURE.test(picture)
    ? element(selector)?.setAttribute('src', picture)
    : element(selector)?.removeAttribute('src');
ipcRenderer.on('bar:picture', (_event, picture: string) =>
  drawPicture('.face img', picture)
);
// One that can't be drawn: the first letters of the name are back.
addEventListener(
  'error',
  ({ target }) => {
    if (target instanceof HTMLImageElement) target.removeAttribute('src');
  },
  true
);
ipcRenderer.on('bar:state', (_event, next: State) => {
  state = next;
  draw();
});
addEventListener('DOMContentLoaded', draw);
let side: SideState | null = null;
/** What is drawn now, by the id of its row or group. */
let drawn = new Map<string, { as: string; node: HTMLElement }>();
/** How far each app's list was scrolled. No word and no id. */
const scrolled = new Map<string, number>();
// Only fixed group names can allocate scroll positions. Never use a row id.
const modules = new Set(['nav-records', 'nav-graph', 'nav-memory']);
function scrollKey(list: SideList) {
  const nav = list.groups[0]?.id ?? '';
  return list.app === 'chat' && modules.has(nav) ? nav : list.app;
}
let selected: string | undefined;
let clears = 0;
let typing: ReturnType<typeof setTimeout> | undefined;
const TYPING_MS = 200;
const inSide = <T extends HTMLElement>(where: string) =>
  document.querySelector<T>(`.side ${where}`);
const say = (event: SideEvent) =>
  ipcRenderer.send('side:event', side?.number, event);
const make = (tag: string, className: string, textContent = '') =>
  Object.assign(document.createElement(tag), { className, textContent });
/** Only for the eye. A screen reader hears it in other words. */
const silent = (node: HTMLElement) =>
  Object.assign(node, { ariaHidden: 'true' });
function shape(name: string): SVGElement {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.ariaHidden = 'true';
  const use = document.createElementNS(space, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
/** What the eye sees at the end is said in whole words. */
function theEnd({ shown = '', mark, said }: SideEnd): HTMLElement {
  const end = make('span', 'side-end');
  end.dataset.hint = said;
  if (mark) {
    const dot = make('i', 'mark');
    dot.dataset.mark = mark;
    end.append(dot);
  }
  end.append(silent(make('span', '', shown)), make('span', 'said', said));
  return end;
}
const turn = () => {
  const node = make('i', 'turn');
  node.append(shape('next'));
  return node;
};
const dots = () => silent(make('i', 'dots', '⋯'));
function theRow(row: SideRow, isOpen: boolean): HTMLElement {
  const { text, line, icon, initials, end, depth = 0, isFolded, menu } = row;
  const { colour } = row;
  const node = make('button', 'side-row');
  node.dataset.row = row.id;
  node.dataset.hint = text;
  node.classList.toggle('two', Boolean(line));
  node.classList.toggle('new', end?.mark === 'new');
  // Folded, only a picture fits, and a dot is none: its colour alone says nothing.
  node.classList.toggle('bare', colour !== undefined || (!icon && !initials));
  if (isOpen) node.setAttribute('aria-current', 'page');
  if (depth) node.style.paddingLeft = `${0.625 + depth}rem`;
  if (isFolded !== undefined) {
    node.ariaExpanded = String(!isFolded);
    node.append(turn());
  }
  if (colour) {
    const dot = silent(make('i', 'hue'));
    dot.dataset.colour = colour;
    node.append(dot);
  } else if (icon) node.append(shape(icon));
  else if (initials) node.append(silent(make('i', 'initials', initials)));
  const words = make('span', 'words');
  words.append(make('span', '', text));
  if (line) words.append(make('span', 'line', line));
  node.append(words);
  if (end) node.append(theEnd(end));
  if (menu) node.append(dots());
  return node;
}
function theName(group: SideGroup): HTMLElement {
  const { id, text = '', isFolded, end, menu } = group;
  const canPress = isFolded !== undefined || menu !== undefined;
  const node = make(canPress ? 'button' : 'div', 'side-name');
  if (canPress) node.dataset.group = id;
  else {
    node.role = 'heading';
    node.ariaLevel = '2';
  }
  if (isFolded !== undefined) {
    node.ariaExpanded = String(!isFolded);
    node.append(turn());
  }
  node.append(make('span', '', text));
  if (end) node.append(theEnd(end));
  if (menu) node.append(dots());
  return node;
}
function theAction({ id, text, isOff }: SideAction, icon?: string) {
  const node = make('button', 'side-act');
  node.dataset.action = id;
  node.dataset.hint = text;
  if (isOff) node.ariaDisabled = 'true';
  if (icon) node.append(shape(icon));
  node.append(make('span', '', text));
  return node;
}
/** The rows and names that the keyboard goes through. */
const stops = () => [
  ...document.querySelectorAll<HTMLElement>(
    '.side-list :is([data-row], [data-group])'
  ),
];
const idOf = (node: HTMLElement | undefined) =>
  node?.dataset.row ?? node?.dataset.group;
/** Tab reaches one of them, and the arrows the others. */
function setStop(to?: HTMLElement): void {
  const all = stops();
  const stop =
    to ?? all.find((one) => one.dataset.row === side?.list?.selected) ?? all[0];
  for (const one of all) one.tabIndex = one === stop ? 0 : -1;
}
const searchField = () => inSide<HTMLInputElement>('input');
function drawFind(list: SideList, place: HTMLElement): void {
  const { search } = list;
  let field = searchField();
  if (!search) {
    field?.parentElement?.remove();
    return;
  }
  if (!field) {
    const box = make('label', 'side-find');
    field = document.createElement('input');
    field.type = 'search';
    field.spellcheck = false;
    field.maxLength = 200;
    field.value = search.answers;
    box.append(shape('search'), field);
    place.append(box);
  } else if ((search.clears ?? 0) > clears) field.value = '';
  clears = search.clears ?? 0;
  field.placeholder = search.label;
  field.ariaLabel = search.label;
}
function drawDo(list: SideList): void {
  const place = inSide('.side-do');
  if (!place) return;
  const { create } = list;
  const as = JSON.stringify(create ?? null);
  if (place.dataset.as !== as) {
    place.dataset.as = as;
    place.querySelector('.side-act')?.remove();
    if (create) place.prepend(theAction(create, 'plus'));
  }
  drawFind(list, place);
}
/** Everything that stands in the list, in its order. What is the same stays. */
function nodesOf(list: SideList): HTMLElement[] {
  const next: typeof drawn = new Map();
  const keep = (id: string, as: string, draw: () => HTMLElement) => {
    const known = drawn.get(id);
    const one = known?.as === as ? known : { as, node: draw() };
    next.set(id, one);
    return one.node;
  };
  const nodes = list.groups.flatMap((group) => {
    const { rows, ...name } = group;
    return [
      ...(group.text
        ? [keep(group.id, JSON.stringify(name), () => theName(group))]
        : []),
      ...rows.map((row) => {
        const isOpen = row.id === list.selected;
        return keep(row.id, JSON.stringify([row, isOpen]), () =>
          theRow(row, isOpen)
        );
      }),
    ];
  });
  drawn = next;
  const { message, hint, isLoading } = list;
  if (isLoading) return [...nodes, ...quiet()];
  if (message && (!nodes.length || list.app === 'chat')) {
    const note = make('p', 'side-note', message.text);
    if (message.isFault) note.role = 'alert';
    nodes.push(note, ...(message.action ? [theAction(message.action)] : []));
  }
  if (hint) nodes.push(make('p', 'side-note', hint));
  return nodes;
}
const quiet = () => [1, 2, 3, 4].map(() => make('div', 'side-quiet'));
function reconcile(place: HTMLElement, nodes: HTMLElement[]) {
  nodes.forEach((node, index) => {
    const there = place.children[index];
    if (there !== node) place.insertBefore(node, there ?? null);
  });
  while (place.children.length > nodes.length) place.lastElementChild?.remove();
}
function drawList(list: SideList, place: HTMLElement, isNew: boolean): void {
  const active = document.activeElement;
  const nav = inSide('.side-nav');
  const had = active instanceof HTMLElement && place.contains(active);
  const at = had ? stops().indexOf(active) : -1;
  const id = had ? idOf(active) : undefined;
  const nodes = nodesOf(list);
  const first = list.groups[0];
  const links =
    list.app === 'chat' &&
    first &&
    (first.id === 'library' || modules.has(first.id))
      ? first.rows.length
      : 0;
  if (nav) reconcile(nav, nodes.splice(0, links));
  reconcile(place, nodes);
  if (isNew && side?.app) place.scrollTop = scrolled.get(scrollKey(list)) ?? 0;
  const all = stops();
  // The same row, or the one that took its place.
  const stay = had
    ? (all.find((one) => idOf(one) === id) ?? all[Math.min(at, all.length - 1)])
    : undefined;
  setStop(stay);
  if (stay && stay !== document.activeElement)
    stay.focus({ preventScroll: true });
  if (list.selected !== selected && !isNew)
    all
      .find((one) => one.dataset.row === list.selected)
      ?.scrollIntoView({ block: 'nearest' });
  selected = list.selected;
}
/** No word of the last list may be left, also not for a screen reader. */
function clearSide(): void {
  clearTimeout(typing);
  hideHint();
  drawn = new Map();
  selected = undefined;
  clears = 0;
  const place = inSide('.side-do');
  place?.replaceChildren();
  place?.removeAttribute('data-as');
  inSide('.side-nav')?.replaceChildren();
  inSide('.side-list')?.replaceChildren(
    ...(side?.isShown && side.isComing ? quiet() : [])
  );
  tell(inSide('.said[role=status]'), '');
}
function drawSide(): void {
  const place = inSide('.side-list');
  const box = element('.side');
  if (!side || !place || !box) return;
  const { app, isShown, list } = side;
  document.documentElement.dataset.side = isShown ? 'yes' : 'no';
  box.hidden = !isShown;
  if (!list || !app) return clearSide();
  const isNew = selected === undefined && !drawn.size;
  if (isNew) place.replaceChildren();
  place.ariaLabel = list.name;
  place.role = 'region';
  drawDo(list);
  drawList(list, place, isNew);
  tell(inSide('.said[role=status]'), list.heard ?? '');
}
type Position = { grid: number; pins: number; button: HTMLElement | null };
let previous: Position | null = null; // The picker is the grid itself.
const pickerOpen = () => document.documentElement.dataset.picker === 'yes';
function togglePicker(open: boolean): void {
  const root = document.documentElement;
  const button = element('.side-apps');
  if (!button || open === pickerOpen()) return;
  root.dataset.picker = open ? 'yes' : 'no';
  button.ariaExpanded = String(open);
  if (open) element('.apps button')?.focus();
  else if (document.activeElement?.closest('.apps')) button.focus();
}
ipcRenderer.on('side:state', (_event, next: SideState) => {
  const wasShown = side?.isShown === true;
  const active = document.activeElement;
  const back = active?.matches('[data-press=back]');
  const changedModule =
    side?.list && next.list && scrollKey(side.list) !== scrollKey(next.list);
  const isOther = side?.number !== next.number || changedModule;
  const grid = element('.apps');
  const pins = element('.pins');
  if (!wasShown && next.isShown) {
    previous = {
      grid: grid?.scrollTop ?? 0,
      pins: pins?.scrollTop ?? 0,
      button:
        active instanceof HTMLButtonElement && grid?.contains(active)
          ? active
          : null,
    };
  }
  if (!next.isShown || isOther) togglePicker(false);
  side = next;
  if (isOther) clearSide();
  drawSide();
  if (wasShown && !next.isShown && previous) {
    if (grid) grid.scrollTop = previous.grid;
    if (pins) pins.scrollTop = previous.pins;
    if (next.app && (back || document.hasFocus())) {
      const origin = previous.button;
      const [current] = visible('.apps [aria-current]');
      const button = origin && isShown(origin) ? origin : current;
      button?.focus({ preventScroll: true });
    }
    previous = null;
  }
});
ipcRenderer.on('side:focus', (_event, where: unknown) => {
  togglePicker(false);
  const field = searchField();
  if (where !== 'search' || !field)
    return (
      stops().find((row) => row.tabIndex === 0) ?? inSide('.side-nav button')
    )?.focus();
  field.focus();
  field.select();
});
addEventListener('DOMContentLoaded', drawSide);
const rowAt = (event: Event) =>
  event.target instanceof Element
    ? event.target.closest<HTMLElement>('.side :is([data-row], [data-group])')
    : null;
const fold = (row: HTMLElement) =>
  say({
    is: 'fold',
    id: idOf(row) ?? '',
    isFolded: row.ariaExpanded === 'true',
  });
const openMenu = (row: HTMLElement, x: number, y: number) =>
  ipcRenderer.send('side:menu', side?.number, idOf(row), x, y);
addEventListener('click', (event) => {
  const button = buttonOf(event);
  const action = button?.dataset.action;
  if (action && button?.ariaDisabled !== 'true')
    return say({ is: 'do', action });
  const row = rowAt(event);
  const { target } = event;
  if (!row || !(target instanceof Element)) return;
  if (!row.closest('.side-nav')) setStop(row);
  if (target.closest('.dots')) openMenu(row, event.clientX, event.clientY);
  else if (target.closest('.turn')) fold(row);
  else if (row.dataset.row) say({ is: 'open', id: row.dataset.row });
  else if (row.ariaExpanded !== null) fold(row);
});
addEventListener('contextmenu', (event) => {
  const row = rowAt(event);
  if (!row) return;
  // With a key there is no place of the mouse.
  const { left, bottom } = row.getBoundingClientRect();
  const isMouse = event.button === 2 || event.clientX > 0;
  openMenu(
    row,
    isMouse ? event.clientX : left,
    isMouse ? event.clientY : bottom
  );
});
addEventListener('keydown', (event) => {
  const { key, metaKey, ctrlKey, altKey, shiftKey, repeat } = event;
  const isBare = !metaKey && !ctrlKey && !altKey;
  const isBack = key === 'Tab' && shiftKey && isBare;
  const isOutside = state?.folded && state.outside;
  if (isBack && isOutside && event.target === element('.library')) {
    event.preventDefault();
    ipcRenderer.send('bar:outside');
    return;
  }
  // A held key does it once: the next row takes the place of a deleted one.
  const isOnce = ['Enter', 'Backspace', 'Delete'].includes(key);
  if (repeat && isOnce && buttonOf(event)?.closest('.side'))
    return event.preventDefault();
  const field = searchField();
  if (event.target === field && field && !event.isComposing) {
    if (key === 'ArrowDown') stops()[0]?.focus();
    else if (key === 'Escape' && field.value) {
      field.value = '';
      searchSoon(0);
    } else return;
    event.preventDefault();
    return;
  }
  const row = rowAt(event);
  if (!row || row.closest('.side-nav') || metaKey || ctrlKey || altKey) return;
  const all = stops();
  const at = all.indexOf(row);
  const end = all.length - 1;
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: end }[key];
  const isOpen = row.ariaExpanded === 'true';
  if (to !== undefined) {
    if (to < 0) field?.focus();
    else if (all[to]) {
      setStop(all[to]);
      all[to].focus();
    }
  } else if (key === 'ArrowLeft' && isOpen) fold(row);
  else if (key === 'ArrowRight' && row.ariaExpanded === 'false') fold(row);
  else if (key === 'F10' && shiftKey) {
    const { left, bottom } = row.getBoundingClientRect();
    openMenu(row, left, bottom);
  } else if (key === 'Backspace' || key === 'Delete') {
    const id = idOf(row) ?? '';
    const part =
      side?.list?.groups.find((group) => group.id === id) ??
      side?.list?.groups
        .flatMap(({ rows }) => rows)
        .find((one) => one.id === id);
    const action = side?.list?.menus?.[part?.menu ?? '']?.find(
      (one) => one.isDelete
    );
    if (action) say({ is: 'menu', id, action: action.id });
  } else return;
  event.preventDefault();
});
/** Not while a letter with its accents is still being put together. */
function searchSoon(ms = TYPING_MS): void {
  clearTimeout(typing);
  typing = setTimeout(() => {
    const field = searchField();
    if (field) say({ is: 'search', text: field.value });
  }, ms);
}
addEventListener('input', (event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  if (!(event as InputEvent).isComposing)
    searchSoon(event.target.value ? TYPING_MS : 0);
});
addEventListener('compositionend', () => searchSoon());
addEventListener(
  'scroll',
  ({ target }) => {
    if (side?.app && side.list && target === inSide('.side-list'))
      scrolled.set(scrollKey(side.list), (target as HTMLElement).scrollTop);
  },
  true
);
/** What the hint names now. The app draws it over the page beside the sidebar. */
let hinted: HTMLElement | null = null;
function hideHint(): void {
  if (hinted) ipcRenderer.send('bar:hint', null);
  hinted = null;
}
/** The whole name, where the sidebar shows none or only its beginning. */
function showHint(one: HTMLElement | null, byKey = false): void {
  if (!byKey && one && one === hinted) return;
  hideHint();
  if (!one) return;
  const spans = one.querySelectorAll<HTMLElement>('span:not(.said)');
  const words = [...spans].filter(isShown);
  // Without a word of its own, only a screen reader knows its name.
  const isWhole =
    words.length > 0 &&
    !one.matches('.side-end') &&
    words.every((word) => word.scrollWidth <= word.clientWidth);
  const label = one.dataset.hint || one.ariaLabel || words[0]?.textContent;
  if (!label || (isWhole && !state?.folded)) return;
  hinted = one;
  const keys = one.dataset.press === 'search' ? ' ⌘K' : '';
  ipcRenderer.send('bar:hint', label + keys, placeOf(one), byKey);
}
/** Folded, the button that opens the sidebar may stand on the page beside it. */
function toOutside(from: unknown): boolean {
  if (!state?.folded || !state.outside) return false;
  if (!(from instanceof HTMLElement) || !from.matches('.fold')) return false;
  if (document.hasFocus() && from.matches(':focus-visible'))
    ipcRenderer.send('bar:outside');
  from.blur();
  return true;
}
ipcRenderer.on('bar:focus', (_event, press: 'fold' | 'library') =>
  press === 'fold' && state?.folded && state.outside
    ? ipcRenderer.send('bar:outside')
    : element(`[data-press=${press}]`)?.focus()
);
addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  const grip = element('.grip');
  if (!grip) return;
  let drag: { id: number; x: number; width: number; scale: number } | null =
    null;
  let inside = false;
  const peek = () => {
    if (!state?.automatic) return;
    const focus = root.querySelector(':focus-visible, .side:focus-within');
    ipcRenderer.send(
      'bar:peek',
      inside || !!drag || (document.hasFocus() && !!focus)
    );
  };
  const cancel = () => {
    if (!drag) return;
    const { id } = drag;
    drag = null;
    if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
    ipcRenderer.send('bar:cancel-resize');
    peek();
  };
  addEventListener('blur', () => {
    cancel();
    if (!inside || !state?.automatic) ipcRenderer.send('bar:peek', false);
  });
  const hover = (event: PointerEvent) => {
    inside = event.type === 'pointerenter';
    peek();
  };
  root.addEventListener('pointerenter', hover);
  root.addEventListener('pointerleave', hover);
  root.addEventListener('focusin', (event) => {
    if (toOutside(event.target)) return;
    const button = buttonOf(event);
    showHint(button?.matches(':focus-visible') ? button : null, true);
    peek();
  });
  root.addEventListener('focusout', () => {
    hideHint();
    queueMicrotask(() => {
      if (state?.automatic) peek();
      else if (!root.querySelector('.side:focus-within'))
        ipcRenderer.send('bar:peek', false);
    });
  });
  root.addEventListener('pointerout', ({ relatedTarget: to }) => {
    if (!(to instanceof Node && hinted?.contains(to))) hideHint();
  });
  root.addEventListener('scroll', hideHint, true);
  root.addEventListener('wheel', hideHint, true);
  root.addEventListener('pointerdown', hideHint, true);
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    hideHint();
    cancel();
    if (!pickerOpen()) return;
    event.preventDefault();
    togglePicker(false);
    element('.side-apps')?.focus();
  });
  grip.addEventListener('keydown', (event) => {
    if (!state) return;
    const delta = event.key === 'ArrowRight' ? 8 : -8;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    ipcRenderer.send('bar:resize', state.width + delta, true);
  });
  grip.addEventListener('pointerdown', (event) => {
    if (!state || event.button !== 0 || drag) return;
    root.setPointerCapture(event.pointerId);
    const scale = Number.parseFloat(getComputedStyle(root).fontSize) / 16;
    drag = { id: event.pointerId, x: event.screenX, width: state.width, scale };
  });
  const resize = (event: PointerEvent) => {
    if (
      drag?.id !== event.pointerId ||
      !root.hasPointerCapture(event.pointerId)
    )
      return;
    const width = drag.width + (event.screenX - drag.x) / drag.scale;
    const finish = event.type === 'pointerup';
    ipcRenderer.send('bar:resize', width, finish);
    if (finish) {
      drag = null;
      peek();
    }
  };
  root.addEventListener('pointermove', resize);
  root.addEventListener('pointerup', resize);
  root.addEventListener('lostpointercapture', (event) => {
    if (event.pointerId === drag?.id) cancel();
  });
});
