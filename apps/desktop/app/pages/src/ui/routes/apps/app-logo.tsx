import { Globe, Mail } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import { useId, useMemo } from 'react';
import type { AppId } from '../../../../../src/shared/apps/list';
import {
  appLogo,
  appSymbol,
  hasLogo,
} from '../../../../../src/shared/apps/logos';

const drawn = (app: AppId | 'platform') => {
  const name = app === 'ai' ? 'ai-studio' : app;
  return hasLogo(name) ? name : null;
};
/** For an app that has no logo of its own yet. */
const Plain = ({ app, className }: { app: string; className?: string }) => {
  const Icon = app === 'mail' ? Mail : Globe;
  return (
    <Icon className={cn('block shrink-0', className)} aria-hidden="true" />
  );
};

/** An app's own logo. Its name stands beside it. */
export function AppLogo({
  app,
  className,
}: {
  app: AppId | 'platform';
  className?: string;
}) {
  // The same logo can be in the sidebar and on the page, and its colours are found by name.
  const place = useId().replace(/[^\w-]/g, '');
  const name = drawn(app);
  const drawing = useMemo(
    () => name && { __html: appLogo(name, place) },
    [name, place]
  );
  if (!drawing) return <Plain app={app} className={className} />;
  return (
    <span
      className={cn('block shrink-0 [&>svg]:size-full', className)}
      aria-hidden="true"
      // oxlint-disable-next-line react/no-danger -- a fixed drawing of ours, made from no input
      dangerouslySetInnerHTML={drawing}
    />
  );
}

/** The same drawing in the colour of the words beside it, for the sidebar. */
export function AppSymbol({
  app,
  className,
}: {
  app: AppId | 'platform';
  className?: string;
}) {
  const name = drawn(app);
  const drawing = useMemo(() => name && { __html: appSymbol(name) }, [name]);
  if (!drawing) return <Plain app={app} className={className} />;
  return (
    <span
      className={cn('block shrink-0 [&>svg]:size-full', className)}
      aria-hidden="true"
      // oxlint-disable-next-line react/no-danger -- a fixed drawing of ours, made from no input
      dangerouslySetInnerHTML={drawing}
    />
  );
}
