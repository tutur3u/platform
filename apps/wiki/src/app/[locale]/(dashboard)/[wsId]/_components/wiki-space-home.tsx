import { FilePlus, FileText } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { WikiVisibilityBadge } from '@tuturuuu/ui/wiki/wiki-visibility-badge';
import { buildWikiTree } from '@tuturuuu/wiki-core/source';
import { Link } from '@/i18n/routing';
import { getTranslations } from 'next-intl/server';
import type { WikiSpaceContext } from '../_lib/context';
import { wikiHref } from '../_lib/routes';
import { WikiSpaceActions } from './wiki-space-actions';

export async function WikiSpaceHome({
  ctx,
  ws,
}: {
  ctx: WikiSpaceContext;
  ws: string;
}) {
  const t = await getTranslations('wiki.space');
  const href = wikiHref(ws);
  const roots = buildWikiTree(ctx.pages);
  const newPage = ctx.access.canEdit && (
    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
    <Button asChild className="gap-2" size="sm">
      <Link href={href.create(ctx.space.slug)}>
        <FilePlus aria-hidden className="size-4" />
        {t('new_page')}
      </Link>
    </Button>
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 px-4 py-6 md:px-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <h1 className="font-semibold text-2xl tracking-tight">
              {ctx.space.title}
            </h1>
            <WikiVisibilityBadge visibility={ctx.space.visibility} />
          </div>
          <div className="flex flex-wrap gap-2">
            <WikiSpaceActions
              canManage={ctx.access.canManage}
              space={{
                slug: ctx.space.slug,
                title: ctx.space.title,
                visibility: ctx.space.visibility,
                hasShareLink: ctx.space.has_share_link,
              }}
              wsId={ctx.wsId}
            />
            {newPage}
          </div>
        </div>
        {ctx.space.description && (
          <p className="max-w-2xl text-muted-foreground">
            {ctx.space.description}
          </p>
        )}
      </header>
      {roots.length === 0 ? (
        <Empty
          action={newPage || undefined}
          dashed
          description={t('empty_description')}
          headingLevel={2}
          icon={FileText}
          title={t('empty_title')}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {roots.map((page) => (
            <li key={page.id}>
              <Link
                className="flex h-full flex-col gap-1.5 rounded-lg border bg-card p-4 transition-colors hover:bg-accent"
                href={href.page(ctx.space.slug, page.path)}
              >
                <span className="flex items-center gap-2 font-medium">
                  <FileText
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="truncate">{page.title}</span>
                </span>
                {page.excerpt && (
                  <span className="line-clamp-2 text-muted-foreground text-sm">
                    {page.excerpt}
                  </span>
                )}
                {page.children.length > 0 && (
                  <span className="mt-auto text-muted-foreground text-xs">
                    {t('child_count', { count: page.children.length })}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
