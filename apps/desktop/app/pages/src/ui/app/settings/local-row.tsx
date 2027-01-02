import { Ellipsis } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';

/** A model or a service: its name, one line about it, and one place for controls. */
export function LocalRow({
  name,
  status,
  isProblem = false,
  children,
  below,
}: {
  name: string;
  status: string;
  isProblem?: boolean;
  children?: ReactNode;
  below?: ReactNode;
}) {
  return (
    <div data-local-row="" className="px-4 py-3 md:px-5">
      <div className="flex min-h-9 items-center justify-between gap-4">
        <div className="min-w-0">
          <h4 className="wrap-anywhere font-medium text-sm">{name}</h4>
          <p
            role={isProblem ? 'alert' : undefined}
            className={`wrap-anywhere text-sm tabular-nums ${isProblem ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {status}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">{children}</div>
      </div>
      {below}
    </div>
  );
}

export function IconButton({
  label,
  isBusy,
  onClick,
  children,
}: {
  label: string;
  isBusy?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      aria-label={label}
      title={label}
      disabled={isBusy}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

export function RowMenu({
  label,
  isBusy,
  children,
}: {
  label: string;
  isBusy: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={label}
          disabled={isBusy}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
