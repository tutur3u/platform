/**
 * Shows every `title` in Lumen's own hint instead of the browser's, which does not follow the theme.
 * While the pointer is on an element its `title` is empty, so the browser stays silent, and the same words stand in
 * `aria-label` or `aria-description`, so that nothing changes for a screen reader. All of it is undone on leaving.
 */

const FIRST = 400;
const NEXT = 100;
/** The next hint opens faster for this long after one was seen. */
const RECENT = 500;
const GAP = 8;
/** On anything larger the hint opens beside the pointer. */
const WIDE = 240;
const TALL = 64;
/** Moving with these keys shows the hint of what they reach. */
const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
/** Named by their title even when they hold text. */
const NAMED_BY_TITLE = 'li, [role=listitem], [role=group], [role=region], [role=img], [role=separator]';
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';

interface Held { element: HTMLElement; title: string; aria?: 'aria-label' | 'aria-description'; watch: MutationObserver }

/** Where a hint of this size goes: below, above when there is no room, and always inside the window. */
export function placeHint(at: { left: number; right: number; top: number; bottom: number }, size: { width: number; height: number }, room: { width: number; height: number }) {
  const inside = (value: number, most: number) => Math.round(Math.max(GAP, Math.min(value, most - GAP)));
  const below = at.bottom + GAP;
  const top = below + size.height <= room.height - GAP ? below : at.top - GAP - size.height;
  return { left: inside((at.left + at.right - size.width) / 2, room.width - size.width), top: inside(top, room.height - size.height) };
}

const plain = (text: string) => text.replace(/\s+/g, '');

/** The words someone can see in it, without those only a screen reader gets. */
function seenText(element: Element): string {
  let text = '';
  for (const node of element.childNodes) {
    if (node.nodeType === 3) text += node.textContent ?? '';
    else if (node.nodeType === 1) {
      const box = (node as Element).getBoundingClientRect();
      if (box.width > 1 && box.height > 1) text += seenText(node as Element);
    }
  }
  return text;
}

function isCut(element: Element): boolean {
  const clips = (item: Element) => { const style = getComputedStyle(item); return style.overflowX !== 'visible' || style.overflowY !== 'visible'; };
  for (const item of [element, ...element.querySelectorAll('*')]) {
    if ((item.scrollWidth > item.clientWidth + 1 || item.scrollHeight > item.clientHeight + 1) && item.clientWidth > 1 && clips(item)) return true;
  }
  // The text itself may be whole and its line cut.
  const box = element.getBoundingClientRect();
  let around = element.parentElement;
  for (let up = 0; around && up < 3; up++, around = around.parentElement) {
    if (box.right > around.getBoundingClientRect().right + 1 && clips(around)) return true;
  }
  return false;
}

/** Whether the hint says more than what is already there to read. */
const saysMore = (element: Element, title: string) => plain(seenText(element)) !== plain(title) || isCut(element);

/** The attribute that says the same to a screen reader while `title` is empty, if one is needed. */
function standIn(element: HTMLElement, title: string): Held['aria'] {
  const has = (name: string) => Boolean(element.getAttribute(name)?.trim());
  // What a field holds is not its name.
  const text = element.matches('input, textarea, select') ? '' : element.innerText ?? element.textContent ?? '';
  const named = has('aria-label') || has('aria-labelledby') || Boolean((element as HTMLInputElement).labels?.length)
    || (!element.matches(NAMED_BY_TITLE) && Boolean(text.trim() || element.querySelector('[aria-label], img[alt]:not([alt=""])')));
  if (!named) return 'aria-label';
  // A browser gives a title as the description too, unless it is the element's own text.
  return plain(text) === plain(title) || has('aria-describedby') || has('aria-description') ? undefined : 'aria-description';
}

/** Starts it for the whole window. Returns what stops it again. */
export function startTitleHints(page: Window = window): () => void {
  const { document } = page;
  const box = document.createElement('div');
  box.setAttribute('data-title-hint', '');
  box.setAttribute('aria-hidden', 'true');
  box.hidden = true;
  const words = document.createElement('span');
  box.append(words);
  document.body.append(box);

  let held: Held | undefined;
  /** What the hint is about to say or says now. */
  let owner: { element: HTMLElement; by: 'pointer' | 'keyboard' } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pointer = { x: 0, y: 0 };
  let moved = false;
  let seenAt = -Infinity;
  const gone = new MutationObserver(() => { if (!owner?.element.isConnected) hide(); });

  const titleOf = (element: HTMLElement) => (held?.element === element ? held.title : element.getAttribute('title') ?? '').trim();

  function hide() {
    clearTimeout(timer);
    if (!box.hidden) { seenAt = Date.now(); gone.disconnect(); }
    box.hidden = true;
    owner = undefined;
  }

  function place() {
    if (!owner) return;
    const { left, right, top, bottom } = owner.element.getBoundingClientRect();
    const at = { left, right, top, bottom };
    const byPointer = owner.by === 'pointer';
    if (right - left > WIDE) at.left = at.right = byPointer ? pointer.x : left + WIDE / 2;
    if (bottom - top > TALL) { at.top = byPointer ? pointer.y : (top + bottom) / 2; at.bottom = at.top + (byPointer ? 2 * GAP : 0); }
    const spot = placeHint(at, box.getBoundingClientRect(), { width: page.innerWidth, height: page.innerHeight });
    box.style.left = `${spot.left}px`;
    box.style.top = `${spot.top}px`;
  }

  function show() {
    const element = owner?.element;
    const title = element && titleOf(element);
    // A hint of the design system is open there, or the menu of this button.
    if (!title || !element.isConnected || document.querySelector('[data-slot="tooltip-content"]:not([data-state="closed"])')
      || element.matches('[aria-haspopup][aria-expanded="true"]') || !saysMore(element, title)) return hide();
    words.textContent = title;
    box.hidden = false;
    place();
    gone.observe(document.body, { childList: true, subtree: true });
  }

  function plan(element: HTMLElement, by: 'pointer' | 'keyboard') {
    hide();
    owner = { element, by };
    const soon = Date.now() - seenAt < RECENT && !element.closest('[data-slot="tooltip-trigger"]');
    timer = setTimeout(show, soon ? NEXT : FIRST);
  }

  /** Empties the title and says the same to a screen reader. */
  function silence(item: Held) {
    if (item.aria && item.element.getAttribute(item.aria) === item.title) item.element.removeAttribute(item.aria);
    item.title = item.element.getAttribute('title') ?? '';
    item.aria = item.title.trim() ? standIn(item.element, item.title) : undefined;
    if (item.aria) item.element.setAttribute(item.aria, item.title);
    item.element.setAttribute('title', '');
  }

  function release() {
    if (!held) return;
    const { element, title, aria, watch } = held;
    watch.disconnect();
    held = undefined;
    if (owner?.by === 'pointer') hide();
    if (aria && element.getAttribute(aria) === title) element.removeAttribute(aria);
    if (element.getAttribute('title') === '') element.setAttribute('title', title);
  }

  function hold(element: HTMLElement) {
    release();
    const item: Held = { element, title: '', watch: new MutationObserver(() => {
      const now = element.getAttribute('title');
      // Empty is ours. Taken away, there is nothing left to say; anything else is new words, such as "Copied".
      if (now === '') return;
      if (now === null) { release(); return; }
      silence(item);
      if (!box.hidden && owner?.element === element) { words.textContent = item.title; place(); }
    }) };
    held = item;
    silence(item);
    item.watch.observe(element, { attributes: true, attributeFilter: ['title'] });
    if (item.title.trim()) plan(element, 'pointer');
  }

  function over(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    pointer = { x: event.clientX, y: event.clientY };
    const target = event.target as Element | null;
    const element = target?.closest?.<HTMLElement>('[title]');
    // The editor reads its own page, so nothing is changed in the text someone writes.
    if (!element || element.isContentEditable) { release(); return; }
    if (element !== held?.element) hold(element);
    // A part of it with a hint of its own.
    const own = target!.closest('[data-tip], [data-slot="tooltip-trigger"]');
    if (own && own !== element && element.contains(own)) hide();
  }
  function out(event: PointerEvent) {
    const next = event.relatedTarget as Node | null;
    if (held && !(next && held.element.contains(next))) release();
  }
  const move = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; };
  const press = () => { moved = false; hide(); };
  function key(event: KeyboardEvent) {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    moved = MOVES.has(event.key);
    hide();
  }
  function focus(event: FocusEvent) {
    const target = event.target as HTMLElement | null;
    if (!moved || !target?.matches?.(':focus-visible') || target.isContentEditable) return;
    const element = target.closest<HTMLElement>('[title]');
    // The words may be on what surrounds a single button.
    if (!element || !titleOf(element) || (element !== target && element.querySelectorAll(FOCUSABLE).length > 1)) return;
    plan(element, 'keyboard');
  }
  const blur = () => { if (owner?.by === 'keyboard') hide(); };
  function scroll(event: Event) {
    if (!owner || !(event.target as Node).contains(owner.element)) return;
    // Reaching something by keyboard may scroll it into view.
    if (owner.by === 'pointer') hide(); else if (!box.hidden) place();
  }

  // On the window, after the page's own listeners: some set the title only when the pointer or the focus arrives.
  const listeners: [string, (event: never) => void, boolean][] = [
    ['pointerover', over, false], ['pointerout', out, false], ['pointermove', move, true], ['pointerdown', press, true], ['keydown', key, true],
    ['focusin', focus, false], ['focusout', blur, false], ['scroll', scroll, true], ['resize', hide, false], ['blur', hide, false],
  ];
  for (const [name, run, first] of listeners) page.addEventListener(name, run as EventListener, first);
  return () => {
    for (const [name, run, first] of listeners) page.removeEventListener(name, run as EventListener, first);
    release();
    hide();
    box.remove();
  };
}
