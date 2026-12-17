'use client';
import { Button } from '@tuturuuu/ui/button';
import { Kbd } from '@tuturuuu/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps } from 'react';

export function MailIconButton({
  className,
  shortcut,
  ...props
}: ComponentProps<typeof Button> & {
  /** The key that runs the same command, shown in the tooltip. */
  shortcut?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          {...props}
          aria-describedby={undefined}
          aria-keyshortcuts={shortcut}
          // A menu or popover trigger passes its own slot, and FloatingBar
          // sizes controls by this one.
          data-slot="tooltip-trigger"
          className={cn('size-8 shrink-0', className)}
        />
      </TooltipTrigger>
      <TooltipContent>
        {props['aria-label']}
        {shortcut ? (
          <Kbd aria-hidden className="ms-2">
            {shortcut}
          </Kbd>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}
