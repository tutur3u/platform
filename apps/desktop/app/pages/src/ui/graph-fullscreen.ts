import { type RefObject, useEffect, useState } from 'react';

/** Over the sidebar and the chat button (40), under dialogs, menus and messages (50 and up). */
export const FULLSCREEN = 'fixed inset-0 z-[45] h-dvh overflow-auto bg-background';
const LAYER = 45;

/** Makes what `element` covers unreachable, for the pointer, the keyboard and a screen reader, until the answer is called. The chat says `data-stays`: it moves in front. */
export function coverBehind(element: Element) {
  const covered: Element[] = [];
  // A part with a layer of its own keeps everything in it there. Only without one do its children count.
  const inFront = (item: Element) => {
    const own = getComputedStyle(item).zIndex;
    return own === 'auto' ? [...item.children].some((child) => Number(getComputedStyle(child).zIndex) > LAYER) : Number(own) > LAYER;
  };
  for (let inner = element; inner.parentElement && inner.id !== 'root'; inner = inner.parentElement) {
    for (const other of inner.parentElement.children) {
      if (other === inner || other.hasAttribute('inert') || other.hasAttribute('data-stays') || inFront(other)) continue;
      other.setAttribute('inert', '');
      covered.push(other);
    }
  }
  return () => { for (const other of covered) other.removeAttribute('inert'); };
}

/**
 * Lets part of a page fill the window in place, so nothing in it starts over. What it covers cannot be
 * reached meanwhile, and Escape leaves unless something open in front takes it first.
 */
export function useFullscreen(target: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!on || !element) return;
    const uncover = coverBehind(element);
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
      event.preventDefault();
      setOn(false);
    };
    window.addEventListener('keydown', leave);
    return () => {
      window.removeEventListener('keydown', leave);
      uncover();
    };
  }, [on, target]);
  return [on, setOn] as const;
}

/** Whether someone is writing, so a letter is not a shortcut. */
export const isWriting = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest('input, textarea, select, [role="combobox"]')));
