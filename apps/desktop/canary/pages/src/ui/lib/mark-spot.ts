const SPOT = 'lumen-cited';
/** Enough of its beginning to know the place, also when the end is drawn differently. */
const START = 60;
/** A file can take a while until it is drawn. */
const WAIT_MS = 6_000;

const flat = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').toLowerCase();

/** Where `words` stand in what `root` shows. Bold words or links in between do not matter. */
export function findSpot(root: Element, words: string): Range | undefined {
  const wanted = flat(words).trim().replace(/…$/, '');
  const start = wanted.slice(0, START);
  if (!start) return undefined;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  /** For each letter of `text`: its node and its place there. */
  const from: [Text, number][] = [];
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    // The quote above the text is not the place it stands for.
    if (node.parentElement?.closest('.cited-spot, [hidden], script, style')) continue;
    for (let at = 0; at < node.data.length; at++) {
      const letters = flat(node.data[at]!);
      if (letters === ' ' && (!text || text.endsWith(' '))) continue;
      for (const letter of letters) { text += letter; from.push([node, at]); }
    }
  }
  const at = text.indexOf(start);
  if (at < 0) return undefined;
  const whole = text.startsWith(wanted, at) ? wanted.length : start.length;
  const [first, last] = [from[at]!, from[Math.min(at + whole, from.length) - 1]!];
  const range = document.createRange();
  range.setStart(first[0], first[1]);
  range.setEnd(last[0], last[1] + 1);
  return range;
}

/** Marks the words in `root` and brings them into view once, as soon as they are drawn. Returns what ends it. */
export function markSpot(root: HTMLElement, words: string): () => void {
  const marks = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined' ? CSS.highlights : undefined;
  let frame = 0;
  let mine: Highlight | undefined;
  const look = () => {
    const range = findSpot(root, words);
    if (!range) return;
    stop();
    if (marks) marks.set(SPOT, mine = new Highlight(range));
    const [box, view] = [range.getBoundingClientRect(), root.getBoundingClientRect()];
    if (box.top < view.top || box.bottom > view.bottom) root.scrollTop += box.top - view.top - view.height * 0.3;
  };
  const watch = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(look); });
  // Someone who scrolls or presses a key looks for something else.
  const stop = () => { watch.disconnect(); cancelAnimationFrame(frame); clearTimeout(timer); for (const kind of ['wheel', 'touchmove', 'keydown']) root.removeEventListener(kind, stop); };
  const timer = setTimeout(() => stop(), WAIT_MS);
  watch.observe(root, { childList: true, subtree: true, characterData: true });
  for (const kind of ['wheel', 'touchmove', 'keydown']) root.addEventListener(kind, stop, { passive: true });
  look();
  return () => { stop(); if (mine && marks?.get(SPOT) === mine) marks.delete(SPOT); };
}
