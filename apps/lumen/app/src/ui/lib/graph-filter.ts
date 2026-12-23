import type { GraphContent, GraphNode } from './graph-layout';

/** What the graph shows. Choices of one kind add up, and the kinds narrow each other. */
export interface GraphFilter {
  types: string[];
  projects: string[];
  tags: string[];
  statuses: string[];
  /** The words on the links. */
  links: string[];
  /** Days as YYYY-MM-DD, or empty. */
  from: string;
  to: string;
  linkedOnly: boolean;
  /** Only records without links. */
  looseOnly: boolean;
}
export type FilterList = 'types' | 'projects' | 'tags' | 'statuses' | 'links';
export const NO_FILTER: GraphFilter = { types: [], projects: [], tags: [], statuses: [], links: [], from: '', to: '', linkedOnly: false, looseOnly: false };

export const toggle = (filter: GraphFilter, list: FilterList, value: string): GraphFilter =>
  ({ ...filter, [list]: filter[list].includes(value) ? filter[list].filter((item) => item !== value) : [...filter[list], value] });

/** Hides or shows one type. No type chosen means all of them, so hiding the last one shows everything again. */
export function toggleType(filter: GraphFilter, id: string, all: string[]): GraphFilter {
  const on = new Set(filter.types.length ? filter.types : all);
  if (!on.delete(id)) on.add(id);
  if (all.every((item) => on.has(item))) return { ...filter, types: [] };
  return { ...filter, types: [...all.filter((item) => on.has(item)), ...[...on].filter((item) => !all.includes(item))] };
}
/** Shows one type alone, or all of them again when it already is. */
export const onlyType = (filter: GraphFilter, id: string): GraphFilter =>
  ({ ...filter, types: filter.types.length === 1 && filter.types[0] === id ? [] : [id] });

/** How many filters are on. The types are one, since hiding a single type names all the others. */
export const countFilters = (filter: GraphFilter) =>
  Number(filter.types.length > 0) + filter.projects.length + filter.tags.length + filter.statuses.length + filter.links.length
  + Number(Boolean(filter.from || filter.to)) + Number(filter.linkedOnly) + Number(filter.looseOnly);

/** Letters without case or accents, so "du an" finds "Dự án". */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

const pad = (value: number) => String(value).padStart(2, '0');
export const asDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
/** A record's own date, or else the day it last changed. */
export function dayOf(node: GraphNode): string | undefined {
  if (node.date && /^\d{4}-\d{2}-\d{2}/.test(node.date)) return node.date.slice(0, 10);
  return node.updatedAt === undefined ? undefined : asDay(new Date(node.updatedAt));
}

export interface Choice { value: string; count: number }
export type Choices = Record<FilterList, Choice[]> & { days?: { first: string; last: string } };
type Edge = GraphContent['edges'][number];

/** The filters the data can answer: a list with fewer than two choices would not narrow anything. */
export function filterChoices({ nodes, edges }: GraphContent, projects: ReadonlySet<string>, labelOf: (edge: Edge) => string): Choices {
  const counts = { types: new Map<string, number>(), tags: new Map<string, number>(), statuses: new Map<string, number>(), links: new Map<string, number>() };
  const add = (map: Map<string, number>, value: string) => map.set(value, (map.get(value) ?? 0) + 1);
  let first: string | undefined;
  let last: string | undefined;
  for (const node of nodes) {
    add(counts.types, node.collectionId);
    for (const tag of node.tags ?? []) add(counts.tags, tag.toLowerCase());
    if (node.status) add(counts.statuses, node.status);
    const day = dayOf(node);
    if (day && (!first || day < first)) first = day;
    if (day && (!last || day > last)) last = day;
  }
  for (const edge of edges) add(counts.links, labelOf(edge));
  const list = (map: Map<string, number>, least = 1): Choice[] => map.size < least ? []
    : [...map].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
  const members = projectMembers(edges, projects);
  return {
    types: list(counts.types, 2), tags: list(counts.tags), statuses: list(counts.statuses), links: list(counts.links, 2),
    projects: list(new Map([...members].map(([id, ids]) => [id, ids.size]))),
    ...(first && last && first !== last && { days: { first, last } }),
  };
}

/** Each project with the records that link to it. */
function projectMembers(edges: Edge[], projects: ReadonlySet<string>) {
  const members = new Map<string, Set<string>>();
  const add = (project: GraphNode, other: GraphNode) => {
    if (projects.has(project.collectionId)) members.set(project.id, (members.get(project.id) ?? new Set()).add(other.id));
  };
  for (const { source, target } of edges) { add(source, target); add(target, source); }
  return members;
}

/** The records a filter leaves, or null when it leaves everything. "Linked only" is applied before this. */
export function filterRecords({ nodes, edges }: GraphContent, filter: GraphFilter, projects: ReadonlySet<string>, labelOf: (edge: Edge) => string): Set<string> | null {
  if (!countFilters({ ...filter, linkedOnly: false })) return null;
  const members = filter.projects.length ? projectMembers(edges, projects) : undefined;
  const inProject = members && new Set(filter.projects.flatMap((id) => [id, ...members.get(id) ?? []]));
  const passes = (node: GraphNode) => {
    if (filter.looseOnly && node.degree) return false;
    if (filter.types.length && !filter.types.includes(node.collectionId)) return false;
    if (filter.statuses.length && !filter.statuses.includes(node.status ?? '')) return false;
    if (filter.tags.length && !node.tags?.some((tag) => filter.tags.includes(tag.toLowerCase()))) return false;
    if (inProject && !inProject.has(node.id)) return false;
    if (!filter.from && !filter.to) return true;
    const day = dayOf(node);
    return Boolean(day && (!filter.from || day >= filter.from) && (!filter.to || day <= filter.to));
  };
  const shown = new Set(nodes.filter(passes).map((node) => node.id));
  if (!filter.links.length) return shown;
  // A choice of links leaves only the records they join.
  return new Set(edges.flatMap((edge) => filter.links.includes(labelOf(edge)) && shown.has(edge.source.id) && shown.has(edge.target.id)
    ? [edge.source.id, edge.target.id] : []));
}

/** Records whose title has the words, best first: the start of the title, then of a word, then the most linked. */
export function findRecords(nodes: GraphNode[], text: string): GraphNode[] {
  const needle = fold(text.trim());
  if (!needle) return [];
  return nodes.flatMap((node) => {
    const title = fold(node.title);
    const at = title.indexOf(needle);
    return at < 0 ? [] : [{ node, rank: at === 0 ? 0 : title.includes(` ${needle}`) ? 1 : 2 }];
  }).sort((a, b) => a.rank - b.rank || b.node.degree - a.node.degree || (a.node.title < b.node.title ? -1 : 1)).map(({ node }) => node);
}

/** A record and everything within some steps of it. */
export function recordsWithin(id: string, steps: number, links: { source: { id: string }; target: { id: string } }[]): Set<string> {
  const near = new Map<string, string[]>();
  const add = (from: string, to: string) => { const list = near.get(from); if (list) list.push(to); else near.set(from, [to]); };
  for (const { source, target } of links) { add(source.id, target.id); add(target.id, source.id); }
  const found = new Set([id]);
  let edge = [id];
  for (let step = 0; step < steps && edge.length; step++) {
    edge = edge.flatMap((from) => near.get(from) ?? []).filter((other) => !found.has(other) && found.add(other));
  }
  return found;
}
