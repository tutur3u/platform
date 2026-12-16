'use client';

import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

const usable = (element: HTMLElement | null): element is HTMLElement =>
  !!element?.isConnected &&
  element !== document.body &&
  element !== document.documentElement &&
  element.checkVisibility?.({ visibilityProperty: true }) !== false;

/**
 * The controls an activated element stands for: itself, then the trigger of
 * the popover or menu it sits in, which is still on screen after that closes.
 * Read at activation: a trigger stops naming its popover once it closes.
 */
function openersOf(target: EventTarget | null): HTMLElement[] {
  if (!(target instanceof Element)) return [];
  const element = target.closest<HTMLElement>(
    'button, a, [role="menuitem"], [tabindex]'
  );
  if (!element) return [];
  const popover = element.closest<HTMLElement>(
    '[role="dialog"][id], [role="menu"][id]'
  );
  const trigger = popover
    ? document.querySelector<HTMLElement>(
        `[aria-controls="${CSS.escape(popover.id)}"]`
      )
    : null;
  return trigger ? [element, trigger] : [element];
}

/**
 * Returns focus to the control that opened a dialog, or to the popover or menu
 * that control sat in, when that is still on screen; else to `fallback`.
 */
export function useOpenerFocus(
  open: boolean,
  fallback?: RefObject<HTMLElement | null>,
  /** A control named by whoever asked for the dialog; it comes first. */
  named?: RefObject<HTMLElement | null>
) {
  const origin = useRef<(HTMLElement | null)[]>([]);
  // The control being clicked or pressed right now. A click opens the dialog
  // within the same event, so the record lasts only until the next task.
  const activation = useRef<HTMLElement[]>([]);
  useEffect(() => {
    const record = (event: MouseEvent) => {
      activation.current = openersOf(event.target);
      setTimeout(() => {
        activation.current = [];
      }, 0);
    };
    document.addEventListener('click', record, true);
    return () => document.removeEventListener('click', record, true);
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    origin.current = [
      named?.current ?? null,
      ...(activation.current.length
        ? activation.current
        : openersOf(document.activeElement)),
    ];
    if (named) named.current = null;
  }, [named, open]);
  return (event: Event) => {
    event.preventDefault();
    const candidates = [...origin.current, fallback?.current ?? null];
    origin.current = [];
    requestAnimationFrame(() => {
      for (const target of candidates) {
        if (!usable(target)) continue;
        target.focus({ preventScroll: true });
        if (document.activeElement === target) return;
      }
    });
  };
}
