import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps } from 'react';

/** One group of controls in the row that floats over the graph in full screen. */
export const CAPSULE = 'pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-(--radius-bar) bg-background p-(--bar-padding) shadow-elevation-2 ring-1 ring-border';
/** A button in it. They get narrower together on a small screen, so the row stays one row. */
export const ROW_BUTTON = 'h-8 w-(--row-button) shrink-0 rounded-(--radius-bar-inner)! px-0';
/** From here down, an open search field takes the row. */
export const GIVES_WAY = 'in-data-searching:@max-[40rem]:hidden';

/**
 * The name of a control that shows only an icon. In the row it is drawn below the icon at once, also for the
 * keyboard, and unlike a library tooltip it leaves Escape alone.
 */
export const tip = (compact: boolean | undefined, label: string) => compact ? { 'data-tip': label } : { title: label };

/** An icon that opens something: outlined on the page, bare in the row. */
export function GraphButton({ compact, label, className, ...props }: { compact?: boolean; label: string } & Omit<ComponentProps<typeof Button>, 'aria-label' | 'title'>) {
  return <Button type="button" variant={compact ? 'ghost' : 'outline'} size="icon" aria-label={label} {...tip(compact, label)} {...props} className={cn('shrink-0', compact && ROW_BUTTON, className)} />;
}

/** A number on the corner of an icon. */
export const RowCount = ({ n }: { n: number }) =>
  <span className="-top-1 -right-1 pointer-events-none absolute min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] text-primary-foreground leading-4 tabular-nums">{n > 99 ? '99+' : n}</span>;
