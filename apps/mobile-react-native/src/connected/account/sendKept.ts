import { CalendarAddApi } from '../../data/calendar-add-api';
import { HabitsApi } from '../../data/habits-api';
import {
  keptWork,
  type ServerAccess,
  workspaceAccess,
} from '../../data/workspace-access';
import { WorkspaceRequests } from '../../data/workspace-requests';
import type { MessageKey } from '../../l10n';
import { CalendarAddController } from '../../state/calendar-add-controller';
import { HabitsController } from '../../state/habits-controller';
import { phoneClock } from '../home/cards';

/** Signing out must stay possible while a server does not answer. */
const LONGEST_MS = 15_000;

/**
 * Sends what this phone still keeps for `userId`, in every workspace. Answers
 * with what is left after that, in words, which signing out would delete. Null
 * means that the phone could not tell.
 */
export async function sendKept(
  server: ServerAccess,
  userId: string,
  signal: AbortSignal,
  onSending: () => void
): Promise<readonly MessageKey[] | null> {
  const run = new AbortController();
  const stop = () => run.abort();
  signal.addEventListener('abort', stop);
  const limit = setTimeout(stop, LONGEST_MS);
  try {
    const { keptAdds, keptEntries } = server;
    const [adds, entries] = await Promise.all([
      keptAdds.workspacesOf(userId),
      keptEntries.workspacesOf(userId),
    ]);
    if (adds.length + entries.length > 0) {
      onSending();
      const access = workspaceAccess(server, {
        userId,
        signal: run.signal,
        // What could not be sent is still named, and the person decides.
        sessionEnded: () => {},
      });
      const sent = Promise.allSettled([
        ...entries.map((id) => sendEntries(access, id)),
        ...adds.map((id) => sendAdd(access, id)),
      ]);
      const stopped = new Promise<void>((resolve) => {
        if (run.signal.aborted) resolve();
        run.signal.addEventListener('abort', () => resolve());
      });
      await Promise.race([sent, stopped]);
    }
    return await keptWork(server, userId);
  } catch {
    return null;
  } finally {
    clearTimeout(limit);
    signal.removeEventListener('abort', stop);
    run.abort();
  }
}

type Access = ReturnType<typeof workspaceAccess>;

async function sendEntries(access: Access, workspaceId: string) {
  const habits = new HabitsController(
    workspaceId,
    new HabitsApi(new WorkspaceRequests({ ...access, base: access.tasksBase })),
    phoneClock,
    () => access.newId().toLowerCase(),
    access.sessionEnded,
    access.keptEntries.for(access.userId, workspaceId)
  );
  access.signal.addEventListener('abort', habits.dispose);
  await habits.sendWaiting();
}

/** The same request again, which the server answers with the same event. */
async function sendAdd(access: Access, workspaceId: string) {
  const add = new CalendarAddController(
    workspaceId,
    new CalendarAddApi(access),
    {
      ...access.keptAdds.for(access.userId, workspaceId),
      // Nobody would see the note here, so the text stays and is named.
      toNote: async () => {},
    },
    access.signal,
    { added: () => {}, sessionEnded: access.sessionEnded }
  );
  await add.show();
  await add.tryAgain();
}
