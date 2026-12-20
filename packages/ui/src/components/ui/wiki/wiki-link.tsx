'use client';

import type { AnchorHTMLAttributes, ComponentType, MouseEvent } from 'react';

export type WikiLinkComponent = ComponentType<
  AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }
>;

export type WikiLinkClickHandler = (
  href: string,
  event: MouseEvent<HTMLAnchorElement>
) => void;

/** True only for an unmodified primary-button click that should stay in-tab. */
export function isPlainLeftClick(
  event: MouseEvent<HTMLAnchorElement>
): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
