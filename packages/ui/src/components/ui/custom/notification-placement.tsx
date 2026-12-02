export type NotificationSide = 'top' | 'right' | 'bottom' | 'left';
export type NotificationAlign = 'start' | 'center' | 'end';

export interface NotificationPlacement {
  side: NotificationSide;
  align: NotificationAlign;
  /** Distance from the bell; beside the rail it clears the sidebar's edge. */
  sideOffset?: number;
}

/** Below this width the shared sidebar is a full-width sheet, not a rail. */
const RAIL_MIN_WIDTH = 768;
/** Gap between the sidebar's edge and a panel opened beside it. */
const SIDEBAR_GAP = 8;

/**
 * Where the panel opens relative to the bell. A bell in the shared sidebar
 * (`<aside>`) opens beside the rail so the panel never covers navigation; on
 * narrow screens the sidebar is a sheet, so the panel opens above its footer.
 * Any other bell (navbars, headers) opens below, end-aligned.
 */
export function resolveNotificationPlacement(
  trigger: Element | null,
  viewportWidth: number
): NotificationPlacement {
  const sidebar = trigger?.closest('aside');
  if (sidebar && trigger) {
    if (viewportWidth < RAIL_MIN_WIDTH) return { side: 'top', align: 'end' };
    // The bell sits inside the sidebar, so measure from the sidebar's edge.
    const inset =
      sidebar.getBoundingClientRect().right -
      trigger.getBoundingClientRect().right;
    return {
      side: 'right',
      align: 'end',
      sideOffset: Math.max(0, inset) + SIDEBAR_GAP,
    };
  }
  return { side: 'bottom', align: 'end' };
}

/**
 * Offset for the side the panel actually opens on: the measured sidebar
 * clearance applies whenever that side is the resolved one, including when a
 * caller pins the same side explicitly.
 */
export function notificationSideOffset(
  placement: NotificationPlacement,
  side?: NotificationSide
): number | undefined {
  return (side ?? placement.side) === placement.side
    ? placement.sideOffset
    : undefined;
}
