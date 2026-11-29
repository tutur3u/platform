export interface WikiBacklinkGroup {
  slug: string;
  title: string;
  /** The space of the page being read. */
  current: boolean;
  links: { path: string; title: string }[];
}

/**
 * Groups backlinks by their space: the current space first, then the others
 * by title. `spaces` must hold only spaces the viewer can read; a link from
 * any other space is dropped, as is the page's link to itself.
 */
export function groupWikiBacklinks(
  backlinks: readonly { space_id: string; path: string; title: string }[],
  spaces: readonly { id: string; slug: string; title: string }[],
  current: { id: string; path: string }
): WikiBacklinkGroup[] {
  const readable = new Map(spaces.map((space) => [space.id, space]));
  const groups = new Map<string, WikiBacklinkGroup>();
  for (const link of backlinks) {
    const space = readable.get(link.space_id);
    if (!space) continue;
    if (space.id === current.id && link.path === current.path) continue;
    let group = groups.get(space.id);
    if (!group) {
      group = {
        slug: space.slug,
        title: space.title,
        current: space.id === current.id,
        links: [],
      };
      groups.set(space.id, group);
    }
    if (!group.links.some((item) => item.path === link.path))
      group.links.push({ path: link.path, title: link.title });
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      links: group.links.sort((a, b) => a.title.localeCompare(b.title)),
    }))
    .sort(
      (a, b) =>
        Number(b.current) - Number(a.current) || a.title.localeCompare(b.title)
    );
}
