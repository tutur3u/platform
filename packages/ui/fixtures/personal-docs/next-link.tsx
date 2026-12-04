import type { AnchorHTMLAttributes } from 'react';

// Fixture stand-in for next/link: a plain anchor, so links render as in the app.
export default function Link({
  href,
  prefetch: _prefetch,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  prefetch?: boolean;
}) {
  return <a href={href} {...props} />;
}
