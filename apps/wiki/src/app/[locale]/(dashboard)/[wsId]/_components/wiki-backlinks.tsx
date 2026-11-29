import { Link2 } from '@tuturuuu/icons';
import { Link } from '@/i18n/routing';
import { getTranslations } from 'next-intl/server';
import type { WikiBacklinkGroup } from '../_lib/backlinks';
import { wikiHref } from '../_lib/routes';

/** "Linked from": pages in readable spaces that link here, grouped by space. */
export async function WikiBacklinks({
  ws,
  groups,
}: {
  ws: string;
  groups: WikiBacklinkGroup[];
}) {
  if (groups.length === 0) return null;
  const t = await getTranslations('wiki.reader');
  const href = wikiHref(ws);
  const showSpaces = groups.length > 1 || !groups[0]?.current;
  return (
    <section
      aria-labelledby="wiki-backlinks-heading"
      className="mt-12 space-y-4 border-t pt-6"
    >
      <h2
        className="flex items-center gap-2 font-semibold text-base tracking-tight"
        id="wiki-backlinks-heading"
      >
        <Link2 aria-hidden className="size-4 text-muted-foreground" />
        {t('backlinks')}
      </h2>
      {groups.map((group) => (
        <div className="space-y-2" key={group.slug}>
          {showSpaces && (
            <h3 className="font-medium text-muted-foreground text-sm">
              {group.current ? t('backlinks_this_space') : group.title}
            </h3>
          )}
          <ul className="grid gap-2 sm:grid-cols-2">
            {group.links.map((link) => (
              <li key={link.path}>
                <Link
                  className="block truncate rounded-md border px-3 py-2 text-sm hover:bg-accent"
                  href={href.page(group.slug, link.path)}
                >
                  {link.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
