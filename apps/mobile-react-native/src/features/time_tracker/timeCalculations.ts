/**
 * Pure display formatters for timer durations.
 * Day/week boundaries, week-start numbering, and break-aware elapsed totals
 * are computed by time-tracker logic and passed into screens as props.
 */
export function formatTimerDuration(
  durationMs: number,
  invalidLabel: string
): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return invalidLabel;
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatClockElapsed(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return '00:00:00';
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}
