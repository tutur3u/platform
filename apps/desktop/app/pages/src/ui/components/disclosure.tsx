import { ChevronRight } from '@tuturuuu/icons/lucide';
import type { ComponentProps } from 'react';

// Native disclosure keeps keyboard activation, focus and open-state announcements.
export function Disclosure(props: ComponentProps<'details'>) {
  return <details {...props} data-disclosure="" />;
}

export function DisclosureTitle({ children, ...props }: ComponentProps<'summary'>) {
  return (
    <summary {...props}>
      <ChevronRight aria-hidden="true" data-disclosure-icon="" />
      {children}
    </summary>
  );
}
