/**
 * Remembers what someone was reading before the layout changes, and returns a function that brings it back to
 * the same height. What they are writing in goes first, then the body, then anything else on screen.
 */
export function holdPlace(scroller: HTMLElement | null | undefined): () => void {
  if (!scroller?.scrollTop) return () => {};
  const { top, bottom } = scroller.getBoundingClientRect();
  const seen = (element: Element) => { const box = element.getBoundingClientRect(); return box.height > 0 && box.bottom > top && box.top < bottom; };
  const blocks = 'p, li, h1, h2, h3, h4, h5, h6, tr, pre, dt, dd, button';
  const active = document.activeElement;
  const anchor = active && active !== scroller && scroller.contains(active) && seen(active) ? active
    : [...scroller.querySelectorAll(`[data-record-body] :is(${blocks})`), ...scroller.querySelectorAll(blocks)].find((item) => seen(item) && item.getBoundingClientRect().top >= top);
  if (!anchor) return () => {};
  const before = anchor.getBoundingClientRect().top - top;
  return () => { scroller.scrollTop += anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top - before; };
}
