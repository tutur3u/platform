import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';

// Test-only helpers for DOM-environment component tests.
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

export function renderForTest(node: ReactNode) {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(node));
  return {
    container,
    rerender: (next: ReactNode) => act(() => root.render(next)),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

export function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export function pressKey(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    );
  });
}

export function clickOn(element: Element | null | undefined) {
  if (!element) throw new Error('Element to click was not rendered');
  act(() => {
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
  });
}

/** Every text-like input must carry a non-empty, translated placeholder. */
export function inputPlaceholders(container: HTMLElement) {
  return [...container.querySelectorAll('input, textarea')].map((field) =>
    field.getAttribute('placeholder')
  );
}

/** Lets pending promises and zero-delay timers, as used by dialogs, settle. */
export async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

/** The first button whose text or accessible label equals `name`. */
export function buttonNamed(container: ParentNode, name: string) {
  return [...container.querySelectorAll('button')].find(
    (item) =>
      item.textContent === name || item.getAttribute('aria-label') === name
  );
}

/** Text of the elements an `aria-describedby` attribute points at. */
export function descriptionOf(element: Element | null | undefined) {
  return (element?.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim();
}
