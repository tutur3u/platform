import type { Logger } from '../logs/logger';
import type { Preferences } from '../preferences';
import type { ProjectTrash } from './trash';

type Log = Pick<Logger, 'log'>;
const failed = (logger: Log, error: unknown, id?: string) => logger.log('error', 'app', 'preferences_not_tidied', 'Settings of an erased project are still in the preferences file',
  { id, error: (error as NodeJS.ErrnoException).code ?? 'error' });

/** Right after a project was erased. It is gone, so a failure is only logged. The next start tries again. */
export function forgetSettings(preferences: Preferences, logger: Log, id: string) {
  try { preferences.forgetProject(id); } catch (error) { failed(logger, error, id); }
}

/**
 * At each start: saved views hold names and searches, so they go with an erased project, also when that did not work before.
 * Only at the second start that finds the project gone, because what was removed does not come back.
 */
export function tidySettings(preferences: Preferences, trash: ProjectTrash, logger: Log) {
  try {
    const ids = preferences.projects();
    trash.spareIfNew(ids);
    const gone = trash.goneAgain(ids);
    if (!gone.size) return;
    preferences.forgetProjects(gone);
    logger.log('info', 'app', 'preferences_tidied', 'Removed the settings of erased projects', { projects: gone.size });
  } catch (error) { failed(logger, error); }
}
