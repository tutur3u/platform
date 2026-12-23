export const DATE_TIME_PICKER_LAYOUT_CLASS_NAMES = {
  calendar: 'min-w-0 overflow-x-auto p-2',
  container: '@container min-w-0 overflow-hidden',
  layout: 'flex min-w-0 flex-col @[34rem]:flex-row',
  // The picker is a size container, so it has no width of its own to give a
  // `w-auto` parent. A popover around it must set one, or it collapses.
  // Calendar and time side by side need 34rem, also next to a scrollbar.
  popup: (withTime: boolean) =>
    `max-h-[min(85vh,var(--radix-popover-content-available-height))] w-88 max-w-[calc(100vw-1rem)] overflow-y-auto p-0 sm:max-w-[calc(100vw-2rem)] ${withTime ? 'sm:w-xl' : ''}`,
  time: 'flex min-w-0 flex-col gap-3 border-t p-3 @[34rem]:min-w-52 @[34rem]:flex-1 @[34rem]:border-t-0 @[34rem]:border-l',
} as const;
