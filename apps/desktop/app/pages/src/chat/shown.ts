import { z } from 'zod';
import type { CopiedFrom } from './copy';
import type { Kin } from './kin';
import type { ChatActivity } from './types';

/** What an answer shows is named by its kind and place, or by the ID of a file. Never by words out of the answer. */
export const shownSchema = z.strictObject({ item: z.string().regex(/^[a-z][a-zA-Z0-9-]{0,79}$/), open: z.boolean() });
/** More than an answer can show. The oldest choices go first. */
const MOST = 100;

/** What an answer without an activity gets beside `shown`: older builds read `steps` of every stored activity, and going back to one has to work. */
const NOTHING = { mode: 'standard', steps: [] } as const satisfies ChatActivity;
const isNothing = ({ mode: _, steps, ...more }: ChatActivity) => !steps.length && !Object.keys(more).length;

/** The stored activity of a message: what happened while it was written, and what somebody opened or closed in it since. */
export function readActivity(stored: string | null): { activity?: ChatActivity; shown?: Record<string, boolean>; copied?: CopiedFrom } {
  if (!stored) return {};
  const { shown, copied, kin, ...activity } = JSON.parse(stored) as ChatActivity & { shown?: Record<string, boolean>; copied?: CopiedFrom; kin?: Kin };
  // The first builds with `shown` stored it alone. Those answers are complete again after the next choice in them.
  return { activity: !activity.steps || ((shown || copied || kin) && isNothing(activity)) ? undefined : activity, shown, ...(copied ? { copied } : {}) };
}

/** The same activity with one more choice. A new answer brings its own activity, so the choices end with the old one. */
export function withShown(stored: string | null, { item, open }: z.infer<typeof shownSchema>): string {
  const { shown, ...activity } = JSON.parse(stored ?? '{}') as { shown?: Record<string, boolean> };
  const others = Object.entries(shown ?? {}).filter(([name]) => name !== item);
  return JSON.stringify({ ...NOTHING, ...activity, shown: Object.fromEntries([...others, [item, open]].slice(-MOST)) });
}
