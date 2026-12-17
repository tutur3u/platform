'use client';

import { Button } from '@tuturuuu/ui/button';
import { Kbd } from '@tuturuuu/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import type { ComponentProps } from 'react';

/** A bar button that can show its words. */
export function MailBarButton({
  iconOnly = false,
  shortcut,
  ...props
}: ComponentProps<typeof Button> & {
  iconOnly?: boolean;
  shortcut?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          {...props}
          aria-describedby={undefined}
          aria-keyshortcuts={shortcut}
          size={iconOnly ? 'icon' : 'sm'}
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
