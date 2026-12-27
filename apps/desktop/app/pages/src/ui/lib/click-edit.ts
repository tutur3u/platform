import type { MouseEvent } from 'react';

/** Whether a click is meant to change the value: not on a link or button in it, and not the end of marking text. */
export function meansEdit(event: MouseEvent<HTMLElement>) {
  const inner = (event.target as Element).closest('a, button, input, [role=button]');
  if (inner && inner !== event.currentTarget && event.currentTarget.contains(inner)) return false;
  return !window.getSelection()?.toString();
}

/** Writing goes on after what is there. */
export function caretToEnd(field: HTMLElement) {
  if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === 'text')) field.setSelectionRange(field.value.length, field.value.length);
}
