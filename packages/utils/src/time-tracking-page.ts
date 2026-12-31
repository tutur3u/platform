/** The most rows one grouped time tracking read may ask the database for. */
const MAX_TIME_TRACKING_ROWS = 200;

const positiveInteger = (value: string | null | undefined, fallback: number) =>
  value && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : fallback;

/** Reads `page` and `limit` from an address into values the database accepts. */
export function readTimeTrackingPage(
  input: { limit?: string | null; page?: string | null },
  defaultLimit: number
) {
  return {
    limit: Math.min(
      positiveInteger(input.limit, defaultLimit),
      MAX_TIME_TRACKING_ROWS
    ),
    page: positiveInteger(input.page, 1),
  };
}
