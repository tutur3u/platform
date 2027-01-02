import { Ellipsis, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';

/** The "…" of one thing in a list, and what can be done with it. */
export function MoreMenu({
  label,
  isBusy,
  onCloseAutoFocus,
  children,
}: {
  label: string;
  isBusy: boolean;
  /** Closing gives the focus back to the "…", unless this prevents it. */
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={isBusy}
          aria-label={label}
          title={label}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A service and the state of its key: one line of words, a way to add a key,
 * and below it the keys that are there. All services look the same. The key
 * itself never comes to this page.
 */
export function KeyRow({
  name,
  status,
  isProblem = false,
  isBusy,
  add,
  isMore = false,
  again,
  children,
}: {
  name: string;
  status: string;
  isProblem?: boolean;
  isBusy: boolean;
  /** Opens the window for a key. Left out where none can be added. */
  add?: () => void;
  /** There is a key already, so adding another one is the quieter choice. */
  isMore?: boolean;
  /** Beside a problem that another try may solve. */
  again?: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div data-key-row="" className="px-4 py-3 md:px-5">
      <div className="flex min-h-9 items-center justify-between gap-4">
        <div className="min-w-0">
          <h4 className="wrap-anywhere font-medium text-sm">{name}</h4>
          <p
            role="status"
            className={`wrap-anywhere text-sm ${isProblem ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {status}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {again && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={isBusy}
              onClick={again}
            >
              {t('app.retry')}
            </Button>
          )}
          {add && (
            <Button
              type="button"
              size="sm"
              variant={isMore ? 'ghost' : 'outline'}
              disabled={isBusy}
              aria-label={t('aiModels.addFor', { service: name })}
              onClick={add}
            >
              <Plus aria-hidden="true" />
              {t('aiModels.add')}
            </Button>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}
