/** Whether the disk said it, and not the engine or the app. */
export const isOfDisk = (error: unknown): boolean =>
  error instanceof Error && 'syscall' in error && 'code' in error;

/** Fixed words for what the disk said. Its own would name a folder. */
export function diskCode(error: unknown): string {
  const { code } = (error ?? {}) as { code?: string };
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'disk_full';
  return 'not_saved';
}
