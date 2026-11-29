import type { WikiSpaceSummary } from '@tuturuuu/internal-api/wiki';
import { BookOpen } from '@tuturuuu/icons';
import { WikiVisibilityBadge } from '@tuturuuu/ui/wiki/wiki-visibility-badge';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { wikiHref } from '../_lib/routes';

export function WikiSpaceCard({
  space,
  ws,
}: {
  space: WikiSpaceSummary;
  ws: string;
}) {
  const t = useTranslations('wiki.home');
  return (
    <Link
      className="group flex min-h-32 flex-col gap-3 rounded-lg border bg-card p-4 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={wikiHref(ws).space(space.slug)}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <BookOpen
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span className="truncate font-medium">{space.title}</span>
        </span>
        <WikiVisibilityBadge visibility={space.visibility} />
      </div>
      {space.description && (
        <p className="line-clamp-2 text-muted-foreground text-sm">
          {space.description}
        </p>
      )}
      {space.page_count !== undefined && (
        <p className="mt-auto text-muted-foreground text-xs">
          {t('page_count', { count: space.page_count })}
        </p>
      )}
    </Link>
  );
}
