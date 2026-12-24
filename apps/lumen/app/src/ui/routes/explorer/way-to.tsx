import { Link } from '@tanstack/react-router';
import type { ComponentProps, ReactNode } from 'react';
import type { WAITING } from '../../improve-api';

/** Where one kind of what waits is answered. */
export function WayTo({ kind, label, children, ...props }: { kind: (typeof WAITING)[number]; label?: string; children: ReactNode } & Pick<ComponentProps<'a'>, 'className' | 'ref'>) {
  const rest = { ...props, 'aria-label': label };
  if (kind === 'inputs') return <Link to="/explorer/sources" search={{ state: 'review' }} {...rest}>{children}</Link>;
  if (kind === 'facts') return <Link to="/explorer/activity" search={{ review: true }} {...rest}>{children}</Link>;
  return <Link to="/graph" search={{ view: 'links', review: kind }} {...rest}>{children}</Link>;
}
