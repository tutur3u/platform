import { NotAllDeleted } from './places.ts';

/**
 * What is saved on this Mac, one file or folder of its own for each. Track goes
 * before Habits, as its times name the habits they belong to.
 */
export const PARTS = [
  ...(['planners', 'track', 'habits', 'vision'] as const),
  ...(['inventory', 'finance', 'drive', 'ai'] as const),
] as const;
export type PartId = (typeof PARTS)[number];

/**
 * `unknown` is never shown as zero: a file that can't be read may hold a lot. Two
 * zeros are not `nothing` either, as copies and files may still be there.
 */
export type Count =
  | { is: 'nothing' }
  | { is: 'unknown' }
  /** Without `trash`, what is deleted there is gone at once. */
  | { is: 'known'; entries: number; trash?: number };

export interface Part {
  id: PartId;
  count(): Promise<Count>;
  /**
   * After `NotAllDeleted` some of it is left, and the app deletes the rest by
   * itself later. After any other error nobody knows, so it is counted again.
   */
  deleteAll(mayDelete: () => boolean): Promise<void>;
}

/** One line of the question: a part that is there, and what it holds. */
export type Line = { id: PartId; count: Exclude<Count, { is: 'nothing' }> };

/** What is left of a part that could not be deleted. */
export type Kept = { id: PartId; count: Count };

export type Outcome =
  /** Something was added since the question, so it is asked again. */
  | { is: 'changed'; lines: Line[] }
  | {
      is: 'done';
      gone: PartId[];
      /** Not all of it is gone yet. The app deletes the rest by itself. */
      left: PartId[];
      /** These could not be deleted, or not all of it. What is there now. */
      kept: Kept[];
    };

const countOf = (part: Part): Promise<Count> =>
  part.count().catch(() => ({ is: 'unknown' }));

/** What the person reads before they say yes. Parts with nothing are left out. */
export async function linesOf(parts: readonly Part[]): Promise<Line[]> {
  const lines: Line[] = [];
  for (const part of inOrder(parts)) {
    const found = await countOf(part);
    if (found.is !== 'nothing') lines.push({ id: part.id, count: found });
  }
  return lines;
}

/** Whether the person was told of all that is in `now`. */
export function wasTold(told: readonly Line[], now: readonly Line[]): boolean {
  return now.every(({ id, count }) => {
    const before = told.find((line) => line.id === id)?.count;
    if (!before) return false;
    if (before.is === 'unknown') return true;
    return (
      count.is === 'known' &&
      count.entries <= before.entries &&
      (count.trash ?? 0) <= (before.trash ?? 0)
    );
  });
}

/**
 * Deletes what the person was told of, part by part. Before this, the open pages
 * save. A part that can't be deleted doesn't keep the others, and nothing is
 * deleted any more once `mayDelete` says no, as when the app locks.
 */
export async function deleteEverything(
  parts: readonly Part[],
  told: readonly Line[],
  mayDelete: () => boolean
): Promise<Outcome> {
  const lines = await linesOf(parts);
  if (!wasTold(told, lines)) return { is: 'changed', lines };
  const outcome = {
    ...{ is: 'done' as const, gone: [] as PartId[] },
    ...{ left: [] as PartId[], kept: [] as Kept[] },
  };
  for (const part of inOrder(parts)) {
    const { id } = part;
    // Also a part with nothing to count: files of it may still be there.
    const wasThere = lines.some((line) => line.id === id);
    try {
      if (!mayDelete()) throw new Error('The app was locked before this');
      await part.deleteAll(mayDelete);
      if (wasThere) outcome.gone.push(id);
    } catch (error) {
      if (error instanceof NotAllDeleted) outcome.left.push(id);
      else outcome.kept.push({ id, count: await countOf(part) });
      console.warn('[this-mac] Not all of a part was deleted:', id);
    }
  }
  return outcome;
}

/** Always the same order, and no part twice. */
function inOrder(parts: readonly Part[]): Part[] {
  return PARTS.flatMap((id) => {
    const found = parts.filter((part) => part.id === id);
    if (found.length > 1) throw new Error(`Two parts are called ${id}`);
    return found;
  });
}
