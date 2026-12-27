import { watchDraft } from '../../../../../src/page/draft.ts';
/** The file of a picture, or that it could not be made. */
export type ReadyFile = Uint8Array | 'failed';

/** Whoever types or picks a colour changes the picture many times a second. */
const REST_MS = 150;

/**
 * Makes the file of a picture before anybody asks for it. The app opens the
 * save window only within a second after a click, and Chromium may take longer
 * than that for the file alone. Calling the result stops it, so that the file
 * of an older picture never arrives.
 */
export function makeReady(
  make: () => Promise<Blob>,
  done: (file: ReadyFile) => void
): () => void {
  let isWanted = true;
  const start = async () => {
    let file: ReadyFile = 'failed';
    try {
      file = new Uint8Array(await (await make()).arrayBuffer());
    } catch {
      // Saving says so.
    }
    if (isWanted) done(file);
  };
  const timer = setTimeout(() => void start(), REST_MS);
  return () => {
    isWanted = false;
    clearTimeout(timer);
  };
}

/** Reads files one by one. The last one counts, however long an earlier one takes. */
export interface Newest {
  read<Found>(
    work: () => Promise<Found>,
    done: (found: Found) => void
  ): Promise<void>;
  /** What is still being read no longer counts. */
  forget(): void;
}

export function makeNewest(): Newest {
  let last = 0;
  return {
    async read(work, done) {
      last++;
      const current = watchDraft(
        () => done,
        () => last
      );
      const found = await work();
      if (current()) done(found);
    },
    forget() {
      last++;
    },
  };
}
