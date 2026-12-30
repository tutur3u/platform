import {
  type Check,
  list,
  maybe,
  named,
  oneOf,
  only,
  orNull,
  words,
  yesNo,
} from '../pages/check.ts';

/** What a message of the person offers to remember, as the pages may see it. */
const ID = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
export const id = words(80, ID);
export const uuid = words(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const text = words(20_000);
export const mode = oneOf('off', 'review', 'auto');
const about = only({
  id: uuid,
  turnId: uuid,
  kind: oneOf('link', 'fact', 'concept', 'clarify'),
  status: oneOf('proposed', 'accepted', 'auto', 'skipped', 'undone'),
  stale: yesNo,
});
const titles = named(ID, orNull(only({ title: text })), 1_000);
const parts = {
  link: only({ sourceId: id, targetId: id, label: text }),
  fact: only({ text }),
  concept: only({ title: text }),
  clarify: only({ mention: text, options: list(id, 50) }),
};
const ids = maybe(list(id, 100));
const ended = orNull(
  only({
    ...{ kept: ids, keptLinks: ids, records: ids },
    ...{ choice: maybe(id), existing: maybe(yesNo) },
    relationshipRevisions: maybe(list(only({ label: text }), 100)),
  })
);

export type Status = 'proposed' | 'accepted' | 'auto' | 'skipped' | 'undone';
export type Learned = { id: string; status: Status } & Record<string, unknown>;

/** One of them, flat. The sentence it came from and the engine's notes stay behind. */
export const learned: Check<Learned> = (given) => {
  const { turnId, ...item } = about(given);
  const { payload, records, result } = given as Record<string, unknown>;
  const known = new Map(Object.entries(titles(records)));
  const title = (one: unknown) => known.get(one as string)?.title ?? null;
  const kind = item.kind as keyof typeof parts;
  const part = parts[kind](payload);
  const {
    kept,
    keptLinks,
    choice,
    existing,
    records: made,
    ...of
  } = ended(result) ?? {};
  const [record] = (made ?? []) as string[];
  // The person may have changed both before saying yes.
  const [link] = (of.relationshipRevisions ?? []) as { label: string }[];
  const count = (some: unknown) => (some as string[] | undefined)?.length ?? 0;
  return {
    ...(item as Learned),
    turn: turnId,
    ...(kind === 'link'
      ? {
          from: title(part.sourceId),
          to: title(part.targetId),
          label: link?.label ?? part.label,
        }
      : { text: part.text ?? part.title ?? part.mention }),
    ...(kind === 'clarify' && {
      // One that was deleted can't be meant any more.
      options: (part.options as string[])
        .filter((one) => known.get(one))
        .map((one) => ({ id: one, title: title(one) })),
    }),
    ...(choice !== undefined && { choice: title(choice) }),
    // The record that it made, as it is called now. Null once that is gone.
    ...(record !== undefined && { made: title(record) }),
    ...(existing === true && { existing }),
    ...(count(kept) + count(keptLinks) > 0 && {
      kept: count(kept) + count(keptLinks),
    }),
  };
};
export type OfTurn = { mode: string; items: Learned[] };
/** What one message offered, and whether Lumen may learn now. */
export const ofTurn = only({
  mode,
  items: list(learned, 100),
}) as Check<OfTurn>;
export const turnPath = (turn: unknown) => `/api/learning/turns/${turn}`;
