import {
  type HabitDetailResponse,
  type HabitListResponse,
  parseHabitDetailResponse,
  parseHabitListResponse,
} from '../logic/habits';
import type { JsonRecord } from '../logic/shared/json';
import {
  RequestError,
  workspacePath,
  type WorkspaceRequests,
} from './workspace-requests';

/** Every call stops with `stopped` once `signal` is aborted. */
export interface HabitsService {
  /** The person's own totals and streaks for every active habit. */
  list(workspaceId: string, signal: AbortSignal): Promise<HabitListResponse>;
  /** One habit with its latest entries, of every member. */
  detail(
    workspaceId: string,
    habitId: string,
    signal: AbortSignal
  ): Promise<HabitDetailResponse>;
}

/** Habits through the routes `apps/mobile` uses. */
export class HabitsApi implements HabitsService {
  constructor(private readonly requests: WorkspaceRequests) {}

  async list(workspaceId: string, signal: AbortSignal) {
    const body = await this.requests
      .read(`${habitsPath(workspaceId)}?scope=self`, signal)
      .catch((error: unknown) => {
        // A workspace without habits answers as if the route did not exist.
        throw error instanceof RequestError && error.failure === 'gone'
          ? new RequestError('notEnabled')
          : error;
      });
    const list = readable(body, ['trackers'], parseHabitListResponse);
    if (!list.viewerUserId) throw new RequestError('malformed');
    return list;
  }

  async detail(workspaceId: string, habitId: string, signal: AbortSignal) {
    const body = await this.requests.read(
      `${habitPath(workspaceId, habitId)}?scope=self`,
      signal
    );
    const detail = readable(body, ['entries'], parseHabitDetailResponse);
    if (detail.tracker.id !== habitId) throw new RequestError('malformed');
    return detail;
  }
}

const habitsPath = (workspaceId: string) =>
  `${workspacePath(workspaceId)}/habit-trackers`;
const habitPath = (workspaceId: string, habitId: string) =>
  `${habitsPath(workspaceId)}/${encodeURIComponent(habitId)}`;

/** The parsers read a missing list as an empty one, which would hide habits. */
function readable<T>(
  body: JsonRecord,
  lists: readonly string[],
  parse: (body: JsonRecord) => T
): T {
  if (!lists.every((key) => Array.isArray(body[key]))) {
    throw new RequestError('malformed');
  }
  try {
    return parse(body);
  } catch {
    throw new RequestError('malformed');
  }
}
