import { call } from '../../../this-mac';
import type { View } from './view';

/** Another chat takes it over within this time. After it, everything is freed. */
const KEEP_MS = 3_000;

/**
 * One figure for the window. It belongs to no chat, so it stays when another one
 * opens, and goes when no chat shows it any more.
 */
export function createKeeper(make: () => Promise<View | null>, ms = KEEP_MS) {
  let kept: { view: Promise<View | null> } | undefined;
  let users = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    /** Null if there is no figure. The next one who asks tries again. */
    take(): Promise<View | null> {
      users += 1;
      clearTimeout(timer);
      if (kept) return kept.view;
      const mine = { view: make().catch(() => null) };
      kept = mine;
      void mine.view.then((view) => {
        if (!view && kept === mine) kept = undefined;
      });
      return mine.view;
    },
    give() {
      users -= 1;
      if (users > 0) return;
      timer = setTimeout(() => {
        const last = kept;
        kept = undefined;
        void last?.view.then((view) => view?.dispose());
      }, ms);
    },
  };
}

/** Asks for the file first: without it, none of the 3D code is loaded. */
export async function makeView(
  load: () => Promise<Pick<typeof import('./view'), 'createView'>> = () =>
    import('./view')
): Promise<View | null> {
  const answer = await call('miraStage.figure');
  if (!answer.ok || !ArrayBuffer.isView(answer.value)) return null;
  const { buffer, byteOffset, byteLength } = answer.value;
  const { createView } = await load();
  return createView(new Uint8Array(buffer, byteOffset, byteLength));
}

export const keeper = createKeeper(() => makeView());
