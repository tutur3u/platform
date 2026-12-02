'use client';
import { SettingsDialogFocusContext } from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { useCallSettingsDialog } from './call-settings-link';

const usable = (element: HTMLElement | null): element is HTMLElement =>
  !!element?.isConnected &&
  element !== document.body &&
  element !== document.documentElement &&
  !element.closest('[data-phone-settings-mount]') &&
  element.checkVisibility?.({ visibilityProperty: true }) !== false;

/**
 * The controls an activated element stands for: itself, then the trigger of
 * the popover it sits in, which is still on screen after that popover closes.
 * Read at activation: a trigger stops naming its popover once it closes.
 */
function openersOf(target: EventTarget | null): HTMLElement[] {
  if (!(target instanceof Element)) return [];
  const element = target.closest<HTMLElement>(
    'button, a, [role="menuitem"], [tabindex]'
  );
  if (!element) return [];
  const popover = element.closest<HTMLElement>('[role="dialog"][id]');
  const trigger = popover
    ? document.querySelector<HTMLElement>(
        `[aria-controls="${CSS.escape(popover.id)}"]`
      )
    : null;
  return trigger ? [element, trigger] : [element];
}

/**
 * Keeps the phone's settings dialog mounted, with its own trigger hidden, so
 * links elsewhere in the call can open it while More is closed. Closing it
 * returns focus to the control that opened it, or the popover that control
 * sat in, when that is still on screen; else to `fallback` (the More button),
 * never to the hidden trigger or the page itself.
 */
export function PhoneSettingsMount({
  settings,
  fallback,
}: {
  settings: ReactNode;
  fallback: RefObject<HTMLElement | null>;
}) {
  const { open } = useCallSettingsDialog();
  const origin = useRef<HTMLElement[]>([]);
  // The control being clicked or pressed right now. A click opens settings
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
    origin.current = activation.current.length
      ? activation.current
      : openersOf(document.activeElement);
  }, [open]);
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    const candidates = [...origin.current, fallback.current];
    origin.current = [];
    requestAnimationFrame(() => {
      for (const target of candidates) {
        if (!usable(target)) continue;
        target.focus({ preventScroll: true });
        if (document.activeElement === target) return;
      }
    });
  };
  return (
    <SettingsDialogFocusContext.Provider value={restoreFocus}>
      <div className="hidden" data-phone-settings-mount="">
        {settings}
      </div>
    </SettingsDialogFocusContext.Provider>
  );
}
