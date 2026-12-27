import type { Entry, Kind, Library } from '../../../studio/types';

export function startDraft(revision: string, item?: Entry) {
  return { revision, item, title: item?.title ?? '', body: item?.body ?? '' };
}

type Draft = ReturnType<typeof startDraft>;

// The revision travels with the draft until the person reviews the saved version.
export function reviewDraft(draft: Draft, library: Library) {
  if (draft.revision === library.revision) return null;
  const latest = library.entries.find((entry) => entry.id === draft.item?.id);
  const saved = startDraft(library.revision, latest);
  return {
    keep: { ...saved, title: draft.title, body: draft.body },
    reload: latest ? saved : undefined,
    deleted: Boolean(draft.item && !latest),
  };
}

export function draftWrite(draft: Draft, kind: Kind, library: Library) {
  const { revision, item, title, body } = draft;
  if (revision !== library.revision || !title.trim() || !body.trim()) return null;
  if (item && title.trim() === item.title && body.trim() === item.body) return null;
  return {
    path: item ? 'entries/' + item.id : 'entries',
    method: item ? 'PUT' as const : 'POST' as const,
    body: { revision, kind, title, body },
  };
}
