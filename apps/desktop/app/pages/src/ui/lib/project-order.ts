import type { Directory } from '../../workspaces/catalog';

/** Where a workspace or project goes: before another one, or last. A project can name another workspace. */
export interface Move { id: string; before: string | null; workspaceId?: string }

const put = <Row extends { id: string }>(rows: Row[], row: Row, before: string | null) => {
  const others = rows.filter((item) => item.id !== row.id);
  const at = others.findIndex((item) => item.id === before);
  return others.toSpliced(at < 0 ? others.length : at, 0, row);
};

/** The list after a move, shown while Lumen saves it. The same list when nothing changes. */
export function moved(list: Directory, { id, before, workspaceId }: Move): Directory {
  const workspace = list.workspaces.find((item) => item.id === id);
  const project = list.workspaces.flatMap((item) => item.projects).find((item) => item.id === id);
  if (before === id || (!workspace && !project)) return list;
  const target = workspaceId ?? project?.workspaceId;
  const workspaces = workspace ? put(list.workspaces, workspace, before) : list.workspaces.map((item) => ({
    ...item, projects: item.id === target ? put(item.projects, { ...project!, workspaceId: target }, before) : item.projects.filter((other) => other.id !== id),
  }));
  const order = (rows: Directory['workspaces']) => rows.map((item) => [item.id, ...item.projects.map((entry) => entry.id)].join()).join(';');
  return order(workspaces) === order(list.workspaces) ? list : { ...list, workspaces };
}

const siblings = (list: Directory, id: string): { id: string }[] =>
  list.workspaces.some((item) => item.id === id) ? list.workspaces : list.workspaces.find((item) => item.projects.some((entry) => entry.id === id))?.projects ?? [];

/** One place up or down among its neighbours, or nothing at either end. */
export function step(list: Directory, id: string, by: -1 | 1): Move | undefined {
  const rows = siblings(list, id);
  const at = rows.findIndex((item) => item.id === id);
  if (at < 0 || !rows[at + by]) return;
  return { id, before: (by < 0 ? rows[at - 1] : rows[at + 2])?.id ?? null };
}

/** Dropped on the upper or lower half of another row. */
export function beside(list: Directory, id: string, target: string, below: boolean): Move {
  const rows = siblings(list, target).filter((item) => item.id !== id);
  const workspaceId = list.workspaces.find((item) => item.projects.some((entry) => entry.id === target))?.id;
  const before = below ? rows[rows.findIndex((item) => item.id === target) + 1]?.id ?? null : target;
  return { id, before, ...(workspaceId && { workspaceId }) };
}

/** Its place after a move, for a screen reader. */
export function placeOf(list: Directory, id: string) {
  const rows = siblings(list, id);
  return { n: rows.findIndex((item) => item.id === id) + 1, total: rows.length };
}
