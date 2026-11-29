import { type FlagValue, getFlag } from './args';

const TASK_SEARCH_MODES = ['text', 'semantic', 'hybrid'] as const;
type TaskSearchMode = (typeof TASK_SEARCH_MODES)[number];

export function parseTaskSearchMode(
  flags: Record<string, FlagValue>
): TaskSearchMode {
  const mode = getFlag(flags, 'mode') || 'hybrid';
  if (TASK_SEARCH_MODES.includes(mode as TaskSearchMode)) {
    return mode as TaskSearchMode;
  }

  throw new Error('Invalid task search mode. Use text, semantic, or hybrid.');
}

export function parseTaskSearchPositiveInteger(
  value: string | undefined,
  flagName: string
) {
  if (!value) return undefined;
  const parsed = Number(value);

  if (Number.isInteger(parsed) && parsed > 0) return parsed;

  throw new Error(`${flagName} must be a positive integer.`);
}

export function parseTaskSearchThreshold(value: string | undefined) {
  if (!value) return undefined;
  const parsed = Number(value);

  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
    return parsed;
  }

  throw new Error('--threshold must be a number between 0 and 1.');
}
