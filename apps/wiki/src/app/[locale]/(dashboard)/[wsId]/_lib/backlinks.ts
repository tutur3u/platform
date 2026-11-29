import type {
  WikiPageDetail,
  WikiSpaceSummary,
} from '@tuturuuu/internal-api/wiki';

export interface WikiBacklinkGroup {
  slug: string;
  title: string;
  current: boolean;
  links: { path: string; title: string }[];
}

export function groupWikiBacklinks(
  backlinks: WikiPageDetail['backlinks'],
  spaces: WikiSpaceSummary[],
  activeSpace: string
): WikiBacklinkGroup[] {
  const titles = new Map(spaces.map(({ slug, title }) => [slug, title]));
  const groups = new Map<string, WikiBacklinkGroup>();
  for (const item of backlinks) {
    const title = titles.get(item.space_slug);
    if (!title) continue;
    const group = groups.get(item.space_slug) ?? {
      slug: item.space_slug,
      title,
      current: item.space_slug === activeSpace,
      links: [],
    };
    group.links.push({ path: item.path, title: item.title });
    groups.set(item.space_slug, group);
  }
  return [...groups.values()].sort(
    (a, b) => Number(b.current) - Number(a.current)
  );
}
