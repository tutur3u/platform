/** How many rows of apps the sidebar shows. Home and "Apps" count as apps. */
export const APP_ROWS = [1, 2, 3, 'all'] as const;
export type AppRows = (typeof APP_ROWS)[number];
export const USUAL_APP_ROWS: AppRows = 2;
export const isAppRows = (value: unknown): value is AppRows =>
  APP_ROWS.some((rows) => rows === value);
