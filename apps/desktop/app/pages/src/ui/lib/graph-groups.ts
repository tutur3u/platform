type Member = { id: string; collectionId: string; title: string; degree: number };
type Pair = { source: string; target: string };

export interface Group<T extends Member> {
  /** The project or the most connected record, which also names the group. */
  anchor: T;
  members: T[];
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Most connected first, then by title, so the same records always give the same order. */
export const byDegree = (a: Member, b: Member) => b.degree - a.degree || compare(a.title, b.title) || compare(a.id, b.id);

/** Collections whose records gather others around them, by the name people give them. */
export const isProjectName = (name: string) => /\bprojects?\b|dự án/iu.test(name.normalize('NFC'));

/** A hub has at least this many neighbours, in at least this many groups, and no group holds more than half of them. */
const HUB_NEIGHBOURS = 12;
const HUB_GROUPS = 6;

/**
 * Records that link to many groups at once, such as the person everything belongs to. A link to one says little about
 * where a record belongs. Projects are never hubs, since gathering records is what they are for.
 */
export function findHubs<T extends Member>(nodes: T[], links: Pair[], projects: ReadonlySet<string>): Set<string> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const near = new Map<string, Set<T>>();
  for (const { source, target } of links) for (const [from, to] of [[source, target], [target, source]] as const) {
    const other = byId.get(to);
    if (from === to || !other || !byId.has(from)) continue;
    const list = near.get(from);
    if (list) list.add(other); else near.set(from, new Set([other]));
  }
  const likely = new Set(nodes.filter((node) => !projects.has(node.collectionId) && (near.get(node.id)?.size ?? 0) >= HUB_NEIGHBOURS).map((node) => node.id));
  if (!likely.size) return likely;
  // The groups as they are without these records, so a hub cannot hide by holding them together itself.
  const owner = new Map(groupRecords(nodes, links, projects, likely).flatMap(({ anchor, members }) => members.map((node) => [node.id, anchor.id] as const)));
  return new Set([...likely].filter((id) => {
    const counts = new Map<string, number>();
    for (const node of near.get(id)!) counts.set(owner.get(node.id)!, (counts.get(owner.get(node.id)!) ?? 0) + 1);
    return counts.size >= HUB_GROUPS && Math.max(...counts.values()) * 2 <= near.get(id)!.size;
  }));
}

/**
 * Puts every linked record in one group: with a project it links to, else around the most connected
 * record near it. Records without links are left out. A hub never decides where a record goes: only
 * records that link to nothing else gather around it, and a project never does.
 */
export function groupRecords<T extends Member>(nodes: T[], links: Pair[], projects: ReadonlySet<string>, hubs: ReadonlySet<string> = findHubs(nodes, links, projects)): Group<T>[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const near = new Map<string, Map<T, number>>();
  const tie = (from: string, to: T) => {
    const list = near.get(from) ?? new Map<T, number>();
    list.set(to, (list.get(to) ?? 0) + 1);
    near.set(from, list);
  };
  for (const { source, target } of links) {
    const a = byId.get(source);
    const b = byId.get(target);
    if (!a || !b || a === b) continue;
    tie(source, b);
    tie(target, a);
  }
  const linked = nodes.filter((node) => near.has(node.id)).sort(byDegree);
  const owner = new Map<T, T>();
  const start = (anchor: T) => owner.set(anchor, anchor);
  /** The group a record has the most links into; its own anchor counts for more than a fellow member. */
  const best = (node: T) => {
    const ties = new Map<T, number>();
    for (const [other, count] of near.get(node.id)!) {
      if (hubs.has(other.id)) continue;
      const anchor = owner.get(other);
      if (anchor) ties.set(anchor, (ties.get(anchor) ?? 0) + (anchor === other ? 3 * count : count));
    }
    return [...ties].sort(([a, x], [b, y]) => y - x || byDegree(a, b))[0]?.[0];
  };

  for (const node of linked) if (projects.has(node.collectionId) || hubs.has(node.id)) start(node);
  // Decided together, so the order of records does not matter.
  const first = linked.flatMap((node) => {
    const anchor = owner.has(node) ? undefined : best(node);
    return anchor ? [[node, anchor] as const] : [];
  });
  for (const [node, anchor] of first) owner.set(node, anchor);
  const hubOf = (node: T) => [...near.get(node.id)!.keys()].filter((other) => hubs.has(other.id)).sort(byDegree)[0];
  // What is left gathers around its own best connected records.
  const open = (node: T) => [...near.get(node.id)!.keys()].filter((other) => !owner.has(other));
  const rest = linked.filter((node) => !owner.has(node));
  for (const node of rest.map((item) => ({ item, count: open(item).length })).sort((a, b) => b.count - a.count || byDegree(a.item, b.item))) {
    if (owner.has(node.item)) continue;
    const free = open(node.item);
    const joined = free.length < 3 ? best(node.item) ?? (free.length ? undefined : hubOf(node.item)) : undefined;
    if (joined) owner.set(node.item, joined);
    else {
      start(node.item);
      for (const other of free) owner.set(other, node.item);
    }
  }

  const groups = new Map<T, T[]>();
  for (const node of linked) {
    const anchor = owner.get(node)!;
    const list = groups.get(anchor);
    if (list) list.push(node);
    else groups.set(anchor, [node]);
  }
  // A project whose records all sit elsewhere joins the group it links to most.
  for (const [anchor, members] of [...groups]) {
    if (members.length > 1 || hubs.has(anchor.id)) continue;
    owner.delete(anchor);
    const next = best(anchor);
    owner.set(anchor, next ?? anchor);
    if (!next) continue;
    groups.delete(anchor);
    groups.get(next)!.push(anchor);
  }
  return [...groups].map(([anchor, members]) => ({ anchor, members: members.sort(byDegree) }))
    .sort((a, b) => b.members.length - a.members.length || byDegree(a.anchor, b.anchor));
}
