/** Chats that keep room below their end, with how much they need. */
const rooms = new WeakMap<HTMLElement, () => void>();

/**
 * What was closed can leave a chat shorter than what is on screen, and all of it would slide down. The chat keeps
 * its length then, and gives the empty room back as somebody scrolls up.
 */
function keepRoom(view: HTMLElement, log: HTMLElement, height: number) {
  rooms.get(view)?.();
  let kept = height;
  const set = () => { log.style.minHeight = `${kept}px`; };
  const end = () => { log.style.minHeight = ''; view.removeEventListener('scroll', give); rooms.delete(view); };
  const give = () => {
    kept = Math.min(kept, Math.ceil(view.scrollTop + view.clientHeight));
    set();
    // Its own messages need more by now.
    if (log.offsetHeight > kept + 1) end();
  };
  set();
  view.addEventListener('scroll', give, { passive: true });
  rooms.set(view, end);
}

/** Call it before something below `line` opens or closes, and what it returns right after: the line stays where it is on the screen. */
export function stayPut(line: HTMLElement | null): () => void {
  const view = line?.closest<HTMLElement>('[data-chat-viewport]');
  const log = view?.firstElementChild as HTMLElement | null | undefined;
  if (!line || !view || !log) return () => {};
  const before = line.getBoundingClientRect().top;
  const end = view.scrollTop + view.clientHeight;
  return () => {
    const moved = () => line.getBoundingClientRect().top - before;
    if (Math.abs(moved()) > 0.5 && log.offsetHeight < end) keepRoom(view, log, end);
    view.scrollTop += moved();
  };
}
