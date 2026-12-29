import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const workspace = 'Garden';
const project = 'Seedlings';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;

function untouched(home, id) {
  return (
    typeof id === 'string' &&
    uuid.test(id) &&
    readdirSync(join(home, 'projects', id)).length === 0
  );
}

// Version 1.0.3 creates a folder when adding a project. Its first targeted
// request would create a database, so leave it alone until after the upgrade.
export async function createUnopened(home, request) {
  const { status, value } = await request('POST', 'workspaces', {
    name: workspace,
    project,
  });
  if (
    status !== 200 ||
    value?.name !== project ||
    !uuid.test(value.workspaceId) ||
    !untouched(home, value.id)
  )
    return null;
  return { id: value.id, workspaceId: value.workspaceId };
}

export async function remainsUnopened(home, request, { id, workspaceId }) {
  if (!untouched(home, id)) return false;
  const { status, value } = await request('GET', 'workspaces');
  const group = value?.workspaces?.find((item) => item.id === workspaceId);
  if (
    status !== 200 ||
    group?.name !== workspace ||
    !group.projects?.some((item) => item.id === id && item.name === project)
  )
    return false;
  const reply = await request('GET', 'collections', undefined, 30_000, id);
  return (
    reply.status === 409 &&
    reply.value?.error === 'project_database_unavailable' &&
    untouched(home, id)
  );
}
