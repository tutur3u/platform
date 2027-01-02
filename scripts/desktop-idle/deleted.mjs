// A person who put their first project in Recently deleted and has asked nothing
// since the app started. The engine then refuses to list the answers of that
// project, which is no answer being written, so an update may still restart.
// All of it is made up. Nothing here sends a question.
import {
  addProject,
  addRecord,
  call,
  hasRecord,
} from '../desktop-nightly/lumen-use.mjs';

/** Two projects with a record each. Then the first one is marked as deleted. */
export async function deleteFirst(session) {
  const inFirst = await addRecord(session);
  const { project } = await addProject(session);
  if (!inFirst.list || !project) return null;
  const inSecond = await addRecord(session, project);
  const { value } = await call(session, 'GET', 'workspaces');
  const first = value?.root;
  const named = value?.workspaces
    ?.flatMap(({ projects }) => projects)
    .find(({ id }) => id === first);
  if (!inSecond.list || !named || first === project) return null;
  const gone = await call(session, 'POST', `workspaces/${first}/delete`, {
    name: named.name,
  });
  if (gone.status !== 200 || !gone.value?.ids?.includes(first)) return null;
  return { first, project, lists: [inFirst.list, inSecond.list] };
}

const isGone = ({ status, value }) =>
  status === 410 && value?.error === 'workspace_deleted';

/** Exactly the state of the fault: a refusal there, and no answer elsewhere. */
export async function isUnasked(session, { first, project }) {
  const answers = (of) => call(session, 'GET', 'answers', undefined, 4000, of);
  const [plain, deleted, other] = await Promise.all(
    [undefined, first, project].map(answers)
  );
  return (
    isGone(plain) &&
    isGone(deleted) &&
    other.status === 200 &&
    Array.isArray(other.value) &&
    other.value.length === 0
  );
}

/** Says what is missing, or nothing. It changes nothing. */
export async function missing(session, { first, project, lists }) {
  const { value } = await call(session, 'GET', 'deleted-projects');
  if (!value?.projects?.some(({ id, first: is }) => id === first && is))
    return 'The first project is not in Recently deleted';
  if (!(await hasRecord(session, lists[1], project)))
    return 'The record of the other project is missing';
  return null;
}

/** The same, and at the end the first project is back. */
export async function lostData(session, made) {
  const found = await missing(session, made);
  if (found) return found;
  const { first, lists } = made;
  const path = `deleted-projects/${first}/restore`;
  const back = await call(session, 'POST', path, {});
  if (back.status !== 200) return 'The first project does not come back';
  if (!(await hasRecord(session, lists[0], first)))
    return 'The record of the first project is missing';
  return null;
}
