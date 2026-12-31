import { stoppedBeforeSending } from '../../generate/chosen-model';

/**
 * Adds entries one after another and says how many were added without the model. Once its key or the model itself
 * is refused, the others would end the same way, and each could make the system ask for the key again. They are
 * still added, as they are. `add` gives the reason an entry was not added or not processed, if there is one.
 */
export async function addEntries<Entry>(entries: readonly Entry[], signal: AbortSignal, add: (entry: Entry, index: number, model: boolean) => Promise<string | undefined>) {
  let model = true;
  let without = 0;
  for (const [index, entry] of entries.entries()) {
    if (signal.aborted) break;
    const problem = await add(entry, index, model);
    // Without the model only the adding itself can fail.
    if (!model && !problem) without += 1;
    // A record deleted meanwhile is about one entry only. A reply stopped halfway lost its key or model too.
    if (problem && problem !== 'record_erased' && (stoppedBeforeSending(problem) || ['reply_stopped', 'stays_here_stopped', 'offline_stopped'].includes(problem))) model = false;
  }
  return without;
}
