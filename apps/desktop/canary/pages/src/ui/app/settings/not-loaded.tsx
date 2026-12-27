import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';

/**
 * Says why the choices of a page couldn't be loaded. It is the last thing on the
 * page, and its place is kept free until then, so nothing moves when it comes.
 * Out of sight, its arrow stands still.
 */
export function NotLoaded({
  isAsking,
  again,
  children,
}: {
  isAsking: boolean;
  again: () => void;
  /** Nothing while there is no failure. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      data-not-loaded=""
      className={`flex items-center justify-between gap-4 ${children ? '' : 'invisible'}`}
    >
      <p role="status" className="text-muted-foreground text-sm">
        {children}
      </p>
      {/* It stays while it asks again, so the keyboard keeps its place. */}
      <Button type="button" size="sm" variant="outline" onClick={again}>
        <RefreshCw
          aria-hidden="true"
          className={
            isAsking && children ? 'motion-safe:animate-spin' : undefined
          }
        />
        {t('app.retry')}
      </Button>
    </div>
  );
}
