/** What a signed-in person has in the Flutter app, stored by flutter-data.dart. */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { madeUpSession } from '../flutter-state.mjs';

export const TITLES = {
  note: 'Unsent-signed-in-note-1230',
  task: 'Unsent-signed-in-task-1230',
};

export const makeSignedIn = () => ({
  session: madeUpSession(),
  workspace: randomUUID(),
  list: randomUUID(),
  ...TITLES,
});

/**
 * Flutter counts its own attempts to send a change. Everything else, such as
 * the identifier, the person and the content, has to stay.
 */
const COUNTERS = ['attemptCount', 'lastError', 'status', 'dependencyIssue'];
const withoutCounters = (changes) =>
  changes
    .map((change) =>
      Object.fromEntries(
        Object.entries(change).filter(([name]) => !COUNTERS.includes(name))
      )
    )
    .sort((first, second) => first.id.localeCompare(second.id));

/** Lists what is wrong with the helper's first answer. */
export function findMissing(person, answer) {
  const { user } = JSON.parse(person.session);
  const title = ({ payload }) => payload?.title ?? payload?.name;
  const own = answer.pending.filter(
    ({ userId, workspaceId }) =>
      userId === user.id && workspaceId === person.workspace
  );
  return [
    ...(answer.user === user.id ? [] : ['the signed-in person']),
    ...(own.length === 2 && answer.pending.length === 2
      ? []
      : [`two changes, found ${answer.pending.length}`]),
    ...Object.values(TITLES).filter(
      (wanted) => !own.some((change) => title(change) === wanted)
    ),
    ...findChanged(person, answer, answer),
  ];
}

/** Lists what a later answer lost or changed since the first one. */
export function findChanged(person, first, later) {
  const token = (session) =>
    session ? JSON.parse(session).refresh_token : null;
  return [
    ...(token(later.session) === token(person.session) ? [] : ['the session']),
    ...(later.user === first.user ? [] : ['the signed-in person']),
    ...(isDeepStrictEqual(
      withoutCounters(later.pending),
      withoutCounters(first.pending)
    )
      ? []
      : ['the unsent changes']),
    ...(later.cachedNotes.includes(TITLES.note)
      ? []
      : ['the note in the list']),
  ];
}
