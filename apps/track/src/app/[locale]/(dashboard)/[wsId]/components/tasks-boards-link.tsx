import { Button } from '@tuturuuu/ui/button';
import { getTasksAppUrl } from '@tuturuuu/ui/lib/tasks-app-url';
import { type ComponentProps, useSyncExternalStore } from 'react';

type TasksBoardsLinkProps = Pick<
  ComponentProps<typeof Button>,
  'children' | 'className' | 'size' | 'variant'
> & { wsId: string };

const subscribe = () => () => {};

/** Opens the workspace's boards in the Tasks app with a full page load. */
export function TasksBoardsLink({
  children,
  wsId,
  ...buttonProps
}: TasksBoardsLinkProps) {
  const path = `/${wsId}/boards`;
  // The Tasks address depends on the browser's host, so the server renders the
  // path and the browser replaces it after hydration.
  const href = useSyncExternalStore(
    subscribe,
    () => getTasksAppUrl(path),
    () => path
  );

  return (
    <Button asChild {...buttonProps}>
      <a href={href}>{children}</a>
    </Button>
  );
}
