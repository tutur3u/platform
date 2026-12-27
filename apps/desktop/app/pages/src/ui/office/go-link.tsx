import { useRouter } from '@tanstack/react-router';
import type { ComponentProps } from 'react';

/**
 * A link to a place in the app. It asks the router, so a page with text that could not be saved can refuse. A plain
 * link has changed the address before anybody is asked.
 */
export function GoLink({
  to,
  onOpened,
  ...props
}: Omit<ComponentProps<'a'>, 'href' | 'onClick'> & {
  to: string;
  onOpened?: () => void;
}) {
  const { history } = useRouter();
  return (
    <a
      {...props}
      href={`#${to}`}
      onClick={(event) => {
        event.preventDefault();
        history.push(to);
        onOpened?.();
      }}
    />
  );
}
