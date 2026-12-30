export const BUSY_WORKFLOWS: readonly string[];
export const STUCK_AFTER_HOURS: number;
export function interlock(
  env: Record<string, string>,
  read?: (path: string) => unknown,
  now?: number
): string | null;
