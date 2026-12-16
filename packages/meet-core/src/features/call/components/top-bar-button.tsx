'use client';

/**
 * Shared visual primitive for every Meet in-call top-bar button:
 * - 44px touch target (`size-11`)
 * - Consistent `rounded-full` geometry matching the bottom control bar
 * - Same Sorbet surface (`bg-card/90`), border (`border-border`), elevation,
 *   hover/active/open state, and `focus-visible` ring
 */
export const topBarButtonClass =
  'relative inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card/90 text-foreground shadow-elevation-1 transition-colors duration-150 hover:bg-accent active:bg-accent/80 data-[state=open]:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none';

/**
 * Pill variant of the top-bar primitive for controls that occasionally expand
 * with a short readout (such as the <60 min countdown, reconnect action, or
 * desktop people-rail restore pill), keeping identical height (`h-11`),
 * radius, surface, border, and states.
 */
export const topBarPillClass =
  'relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border bg-card/90 px-3 text-foreground shadow-elevation-1 transition-colors duration-150 hover:bg-accent active:bg-accent/80 data-[state=open]:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none';

/**
 * Non-interactive status variant (e.g., Solo mode indicator) sharing the exact
 * same top-bar button shape, surface, border, and elevation.
 */
export const topBarIndicatorClass =
  'relative inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card/90 text-muted-foreground shadow-elevation-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none';

/** Uniform icon size across every top-bar button. */
export const topBarIconClass = 'size-4 shrink-0';
