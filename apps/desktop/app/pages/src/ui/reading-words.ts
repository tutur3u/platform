import { spokenWords } from '../voice/word-times';
import { reader } from './reader';

// Marks the words while they are read aloud, follows them, and goes to one that is pressed.

const WORD = 'lumen-reading';
/** What stands in a message and is not read. */
const SILENT = 'pre, button, svg, [aria-hidden="true"], .sr-only, .katex, table [role="toolbar"]';
/** What does something of its own when it is pressed. */
const ACTIVE = 'a, button, input, summary, pre, [role="button"], [contenteditable="true"]';
/** How far ahead a spoken word is looked for: past a block of code words or a table heading. */
const AHEAD = 40;
/** After the person scrolls, following waits this long. */
const WAIT_MS = 3_000;

interface ShownWord { text: string; node: Text; from: number; to: number }
const plain = (word: string) => word.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The words on screen, in order. One that changes its style halfway is several here. */
export function shownWords(root: Element): ShownWord[] {
  const words: ShownWord[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest(SILENT)) continue;
    for (const { text, at } of spokenWords(node.data)) words.push({ text: plain(text), node, from: at, to: at + text.length });
  }
  return words;
}

/** For each spoken word its place on screen, or nothing where none fits. Both go forward only. */
export function matchWords(spoken: readonly string[], shown: readonly { text: string }[]): (number | undefined)[] {
  let next = 0;
  return spoken.map((word, index) => {
    const wanted = plain(word);
    const following = index + 1 < spoken.length ? plain(spoken[index + 1]!) : undefined;
    let near: number | undefined;
    for (let at = next; at < Math.min(shown.length, next + AHEAD); at += 1) {
      if (shown[at]!.text !== wanted) continue;
      // A common word can come up early: the word after it has to fit too, unless this is the next one.
      if (at === next || following === undefined || shown[at + 1]?.text === following) { near = at; break; }
    }
    if (near !== undefined) next = near + 1;
    return near;
  });
}

const highlights = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined' ? CSS.highlights : undefined;

/** A folded bubble opens for a word in it that is out of sight. Each bubble of an answer has a fold of its own. */
export function unfold(word: Element | null, bottom: number) {
  const fold = word?.closest('.chat-fold[data-folded]');
  if (fold && bottom > fold.getBoundingClientRect().bottom) fold.parentElement?.querySelector<HTMLElement>(':scope > .chat-fold-toggle')?.click();
}

/** Marks the word being read in `root`, keeps it in view and goes to a word that is pressed. Returns what ends it. */
export function followWords(root: HTMLElement): () => void {
  const marks = highlights();
  const words = reader.words();
  let shown = shownWords(root);
  let places = matchWords(words.map((word) => word.text), shown);
  const viewport = root.closest<HTMLElement>('[data-chat-viewport]');
  let scrolled = 0;
  let marked = -1;
  let frame = 0;

  const refresh = () => { shown = shownWords(root); places = matchWords(words.map((word) => word.text), shown); marked = -1; };
  const mark = () => {
    frame = requestAnimationFrame(mark);
    const at = reader.word();
    const place = at === undefined ? undefined : places[at];
    if (at === undefined || at === marked) return;
    marked = at;
    // Nothing on screen says this word: the last one stays marked.
    if (place === undefined) return;
    if (!shown[place]!.node.isConnected) { refresh(); return; }
    const range = document.createRange();
    range.setStart(shown[place]!.node, shown[place]!.from);
    range.setEnd(shown[place]!.node, shown[place]!.to);
    marks?.set(WORD, new Highlight(range));
    follow(range);
  };
  const follow = (range: Range) => {
    const box = range.getBoundingClientRect();
    unfold(range.startContainer.parentElement, box.bottom);
    if (!viewport || performance.now() - scrolled < WAIT_MS) return;
    const view = viewport.getBoundingClientRect();
    if (box.top >= view.top + view.height * 0.1 && box.bottom <= view.top + view.height * 0.85) return;
    // Someone who scrolled away stays there until the word comes back into view.
    if (scrolled && (box.bottom < view.top || box.top > view.bottom)) return;
    scrolled = 0;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce';
    viewport.scrollBy({ top: box.top - view.top - view.height * 0.35, behavior: calm ? 'auto' : 'smooth' });
  };
  const press = (event: MouseEvent) => {
    const target = event.target as Element;
    if (event.button || event.detail > 1 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || target.closest(ACTIVE) || getSelection()?.isCollapsed === false) return;
    const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const place = caret ? shown.findIndex((word) => word.node === caret.offsetNode && word.from <= caret.offset && caret.offset <= word.to) : -1;
    const at = place < 0 ? -1 : places.findIndex((item) => item !== undefined && item >= place);
    if (at < 0) return;
    scrolled = 0;
    marked = -1;
    reader.seek(at);
  };
  const away = () => { scrolled = performance.now(); };
  root.addEventListener('click', press);
  root.dataset.reading = '';
  viewport?.addEventListener('wheel', away, { passive: true });
  viewport?.addEventListener('touchmove', away, { passive: true });
  frame = requestAnimationFrame(mark);
  return () => {
    cancelAnimationFrame(frame);
    marks?.delete(WORD);
    delete root.dataset.reading;
    root.removeEventListener('click', press);
    viewport?.removeEventListener('wheel', away);
    viewport?.removeEventListener('touchmove', away);
  };
}
