import type { ReactNode } from 'react';
import { safeExternalHref } from './safe-href';

/**
 * A link whose target came from ingested data. Unsafe or unparsable targets
 * render the same text without a link.
 */
export function SafeLink({
  href,
  className,
  children,
}: {
  href: string | null | undefined;
  className?: string;
  children: ReactNode;
}) {
  const safe = safeExternalHref(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={className}
    >
      {children}
    </a>
  );
}
