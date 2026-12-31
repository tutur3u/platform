import type { OwnAnswer } from '../../shared/own-calls.ts';
import { remaining, type Pomodoro } from '../../shared/pomodoro.ts';
import {
  act,
  command,
  reconcile,
  viewOf,
  type TrackerHost,
} from './pomodoro.ts';

export type PhaseEvent =
  | 'finished'
  | 'begin'
  | 'skip'
  | 'reset'
  | 'pause'
  | 'resume';
/** `isElsewhere`: it belongs to the place that is not open. */
export type Watch = (
  plan: Pomodoro,
  event?: PhaseEvent,
  isElsewhere?: boolean
) => void;
const failed: OwnAnswer = { ok: false, why: 'failed' };
export const trackReads = ['timer.read', 'habits.timer'];
export const trackWrites = ['timer.change', 'habits.pomodoro'];

/** Called only inside the Habits write queue. Reconcile before every other
 * operation so an undo cannot run between credit and crash recovery. */
export async function trackerCommands(
  host: TrackerHost,
  request: { name: string; value: object },
  bookRevision: () => string,
  now: Date,
  watch: Watch
): Promise<OwnAnswer | undefined> {
  const { name, value } = request;
  const before = host.loaded.state;
  let notified = false;
  const advanced = await reconcile(host, now, () => {
    notified = true;
    watch(host.loaded.state.plan, 'finished');
  });
  if (!host.valid()) return failed;
  if (!notified)
    watch(
      host.loaded.state.plan,
      advanced &&
        before.plan.run &&
        remaining(before.plan, now.getTime()) === 0 &&
        !host.loaded.state.overlap
        ? 'finished'
        : undefined
    );
  const read = trackReads.includes(name);
  if (!read && !trackWrites.includes(name)) return undefined;
  const fromHabit = name.startsWith('habits.');
  const revision = () => bookRevision() + '/' + host.loaded.revision;
  if (read) {
    if (Object.keys(value).length) return failed;
  } else {
    if (
      Object.keys(value).length !== 2 ||
      !('action' in value) ||
      !('revision' in value)
    )
      return failed;
    if (revision() !== value.revision) return { ok: false, why: 'changed' };
    const action = command(value.action);
    if (
      fromHabit &&
      !['begin', 'pause', 'resume', 'reset', 'skip', 'cancel', 'stop'].includes(
        action.type
      )
    )
      return failed;
    await act(host, action, now);
    if (!host.valid()) return failed;
    switch (action.type) {
      case 'begin':
      case 'pause':
      case 'resume':
      case 'reset':
      case 'skip':
        watch(host.loaded.state.plan, action.type);
        break;
      default:
        watch(host.loaded.state.plan);
    }
  }
  const result = viewOf(host, revision());
  if (fromHabit) result.history = [];
  return { ok: true, value: result };
}
