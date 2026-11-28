/** Page-tree helpers over flat `{ path }` rows (paths are `a/b/c`). */

export interface WikiTreeRow {
  id: string;
  path: string;
  title: string;
  position: number;
}

export type WikiTreeNode<T extends WikiTreeRow = WikiTreeRow> = T & {
  children: WikiTreeNode<T>[];
};

export function parentWikiPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

export function lastWikiSegment(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function joinWikiPath(parent: string, segment: string): string {
  return parent ? `${parent}/${segment}` : segment;
}

/** True when `path` is `ancestor` itself or inside its subtree. */
export function isWithinWikiPath(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

function compare(a: WikiTreeRow, b: WikiTreeRow): number {
  return a.position - b.position || a.title.localeCompare(b.title);
}

/**
 * Nests rows by path. A row whose parent path has no row (an archived or
 * missing parent) is attached at the root so it never disappears.
 */
export function buildWikiTree<T extends WikiTreeRow>(
  rows: readonly T[]
): WikiTreeNode<T>[] {
  const nodes = new Map<string, WikiTreeNode<T>>();
  for (const row of rows) nodes.set(row.path, { ...row, children: [] });
  const roots: WikiTreeNode<T>[] = [];
  for (const node of nodes.values()) {
    const parent = nodes.get(parentWikiPath(node.path));
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const sort = (list: WikiTreeNode<T>[]) => {
    list.sort(compare);
    for (const child of list) sort(child.children);
  };
  sort(roots);
  return roots;
}

/** Ancestors from the root down to (and including) `path`. */
export function wikiBreadcrumbs<T extends WikiTreeRow>(
  rows: readonly T[],
  path: string
): T[] {
  const byPath = new Map(rows.map((row) => [row.path, row]));
  const crumbs: T[] = [];
  const segments = path.split('/');
  for (let index = 1; index <= segments.length; index += 1) {
    const row = byPath.get(segments.slice(0, index).join('/'));
    if (row) crumbs.push(row);
  }
  return crumbs;
}

/** Depth-first order, as shown in the sidebar; used for prev/next links. */
export function flattenWikiTree<T extends WikiTreeRow>(
  tree: readonly WikiTreeNode<T>[]
): WikiTreeNode<T>[] {
  const out: WikiTreeNode<T>[] = [];
  const walk = (list: readonly WikiTreeNode<T>[]) => {
    for (const node of list) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(tree);
  return out;
}

/** Rejects moving a page under itself or one of its descendants. */
export function canMoveWikiPage(fromPath: string, toPath: string): boolean {
  return Boolean(toPath) && !isWithinWikiPath(toPath, fromPath);
}

/** Rewrites a path after its ancestor `from` moved to `to`. */
export function rebaseWikiPath(path: string, from: string, to: string): string {
  return path === from ? to : `${to}${path.slice(from.length)}`;
}
