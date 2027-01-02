import { join } from 'node:path';
import type { UpdateFault } from '../../shared/updates.ts';
import { read } from './stage.ts';

/** Whether the copy was not as it should be, or the new app did not start. */
export function whySpent(folder: string): UpdateFault {
  try {
    const { outcome } = read(join(folder, 'outcome.json')) as {
      outcome?: unknown;
    };
    return outcome === 'refused' ? 'refused' : 'skipped';
  } catch {
    return 'skipped';
  }
}
