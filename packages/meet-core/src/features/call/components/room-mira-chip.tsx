'use client';

import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, type Ref, useId } from 'react';
import { MiraAvatar } from './mira-profile';
import { topBarButtonClass, topBarPillClass } from './top-bar-button';

export type RoomMiraChipState = 'choose' | 'on' | 'off' | 'pausing' | 'host';

const dots: Record<RoomMiraChipState, string> = {
  on: 'bg-dynamic-green',
  choose: 'bg-dynamic-orange',
  pausing: 'bg-dynamic-orange motion-safe:animate-pulse',
  off: 'bg-muted-foreground/50',
  host: 'bg-muted-foreground/50',
};

/**
 * The one Mira control in the call header: the unified top-bar primitive with
 * the Mira mark and a status dot on it (green on, amber while a choice is
 * pending, muted off). With a `label`, the control is a pill that shows the
 * label from `sm` up and stays icon-only on phones. `title` is the full
 * accessible name, desktop tooltip, and popover label.
 */
export function RoomMiraChip({
  state,
  title,
  label,
  description,
  open,
  onOpenChange,
  triggerRef,
  onCloseAutoFocus,
  children,
}: {
  state: RoomMiraChipState;
  title: string;
  /** Visible text beside the mark from `sm` up. */
  label?: string;
  /** What the dot means for this person, read after the name. */
  description?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Lets a popover item return focus to the control before it opens a dialog. */
  triggerRef?: Ref<HTMLButtonElement>;
  /** Runs when the popover closes and returns focus to the control. */
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  const descriptionId = useId();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              aria-label={title}
              aria-describedby={description ? descriptionId : undefined}
              className={
                label ? cn(topBarPillClass, 'max-sm:px-0') : topBarButtonClass
              }
              data-slot="room-mira-chip"
            >
              <span className="relative inline-flex">
                <MiraAvatar size={18} />
                <span
                  aria-hidden="true"
                  data-state={state}
                  className={cn(
                    '-right-1 -bottom-1 absolute size-2 rounded-full ring-2 ring-card',
                    dots[state]
                  )}
                />
              </span>
              {label && (
                <span
                  aria-hidden="true"
                  className="font-medium text-sm max-sm:sr-only"
                >
                  {label}
                </span>
              )}
              {description && (
                <span id={descriptionId} className="sr-only">
                  {description}
                </span>
              )}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
      <PopoverContent
        aria-label={title}
        align="end"
        collisionPadding={12}
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1.5rem))] space-y-3 overflow-y-auto text-sm [--popover-padding:0.875rem]"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
