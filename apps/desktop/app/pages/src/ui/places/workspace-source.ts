import type { OwnAnswer } from '../../../../src/shared/own-calls.ts';
import {
  type Place,
  type PlaceAsk,
  placeCall,
  type Read,
  type Snapshot,
  type Source,
} from '../../../../src/shared/places/contract.ts';

/** `window.tuturuuu.call`, or a made-up one in a test. */
export type Call = (name: string, value: unknown) => Promise<OwnAnswer>;

/** While the page can be seen, it looks this often for what others did. */
const LOOK_MS = 60_000;
/** After an answer that failed at once, so that it never asks in a circle. */
const REST_MS = 5_000;

/** The workspaces of the person who is signed in, for the page of one app. */
export async function workspacesOf(
  app: string,
  call: Call
): Promise<Read<Place[]>> {
  const answer = await call(placeCall(app, 'places'), {});
  return answer.ok
    ? (answer.value as Read<Place[]>)
    : { is: 'closed', why: 'failed' };
}

/** The place that the window has chosen for this page. It may be this Mac. */
export async function placeHere(app: string, call: Call): Promise<Read<Place>> {
  const answer = await call(placeCall(app, 'here'), {});
  return answer.ok
    ? (answer.value as Read<Place>)
    : { is: 'closed', why: 'failed' };
}

/**
 * For a click on "Open again". What the website has refused or stopped may then
 * be asked once more, and only then does it help to look.
 */
export async function askAgain(app: string, call: Call, look: () => void) {
  await call(placeCall(app, 'tryAgain'), {});
  look();
}

/** For a click of the person: the same app and workspace on the website. */
export const openWebsite = async (app: string, call: Call): Promise<boolean> =>
  (await call(placeCall(app, 'website'), {})).ok;

/** One workspace for one app, in the words that this Mac has too. */
export function workspaceSource(app: string, place: Place, call: Call): Source {
  const ask = async <T>(name: PlaceAsk, value: object, failed: T) => {
    const answer = await call(placeCall(app, name), value);
    return answer.ok ? (answer.value as T) : failed;
  };
  const at = { place: place.word };
  const closed = { is: 'closed', why: 'failed' } as const;
  return {
    place,
    before: (question) =>
      ask<Snapshot | null>('before', { ...at, question }, null),
    state: () => ask('state', at, closed),
    list: (name, given = {}) => ask('list', { ...at, name, given }, closed),
    read: (kind, id) => ask('read', { ...at, kind, id }, closed),
    async save(change) {
      const answer = await call(placeCall(app, 'save'), { ...at, change });
      if (answer.ok) return answer.value as never;
      // It may be done. Nobody may take that for a change that failed.
      if (answer.why === 'unknown') return { is: 'unknown', now: null };
      const isWrong = answer.why === 'not-allowed';
      return {
        ...{ is: 'not-saved', why: isWrong ? 'not-valid' : 'failed' },
        ...(answer.field !== undefined && { field: answer.field }),
      };
    },
    async tryAgain() {
      await call(placeCall(app, 'tryAgain'), {});
    },
    onNews(run) {
      let isOver = false;
      const look = async () => {
        let news: number | null = null;
        while (!isOver) {
          const next: number | null = await ask('after', { news }, null);
          if (isOver) return;
          if (next === null) await new Promise((go) => setTimeout(go, REST_MS));
          else if (news !== null && next !== news) run();
          news = next ?? news;
        }
      };
      void look();
      const timer = setInterval(() => {
        if (document.visibilityState === 'visible') run();
      }, LOOK_MS);
      return () => {
        isOver = true;
        clearInterval(timer);
      };
    },
  };
}
