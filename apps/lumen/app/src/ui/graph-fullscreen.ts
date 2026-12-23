import { type RefObject, useEffect, useState } from 'react';

/** Over the sidebar and the chat button (40), under dialogs, menus and messages (50 and up). */
export const FULLSCREEN = 'fixed inset-0 z-[45] h-dvh overflow-auto bg-background';
const LAYER = 45;

/**
 * Lets part of a page fill the window in place, so nothing in it starts over. What it covers cannot be
 * reached meanwhile, and Escape leaves unless something open in front takes it first.
 */
export function useFullscreen(target: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!on || !element) return;
    const covered: Element[] = [];
    for (let inner: Element = element; inner.parentElement && inner.id !== 'root'; inner = inner.parentElement) {
      for (const other of inner.parentElement.children) {
        const front = [other, ...other.children].some((item) => Number(getComputedStyle(item).zIndex) > LAYER);
        if (other === inner || other.hasAttribute('inert') || front) continue;
        other.setAttribute('inert', '');
        covered.push(other);
      }
    }
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
      event.preventDefault();
      setOn(false);
    };
    window.addEventListener('keydown', leave);
    return () => {
      window.removeEventListener('keydown', leave);
      for (const other of covered) other.removeAttribute('inert');
    };
  }, [on, target]);
  return [on, setOn] as const;
}

/** Whether someone is writing, so a letter is not a shortcut. */
export const isWriting = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || Boolean(target.closest('input, textarea, select, [role="combobox"]')));
