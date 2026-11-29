import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { WikiVisibilityBadge } from '@tuturuuu/ui/wiki/wiki-visibility-badge';
import { Link } from '@/i18n/routing';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { WikiSpaceContext } from '../_lib/context';
import { wikiHref } from '../_lib/routes';
import { WikiSpaceDrawer } from './wiki-space-drawer';
import { type WikiTreePage, WikiSpaceTree } from './wiki-space-tree';

export async function WikiSpaceShell({
  ctx,
  ws,
  activePath,
  children,
}: {
  ctx: WikiSpaceContext;
  ws: string;
  activePath?: string;
  children: ReactNode;
}) {
  const t = await getTranslations('wiki.space');
  const href = wikiHref(ws);
  const pages: WikiTreePage[] = ctx.pages.map(
    ({ id, path, title, position, revision }) => ({
      id,
      path,
      title,
      position,
      revision,
    })
  );
  const tree = {
    activePath,
    canEdit: ctx.access.canEdit,
    pages,
    spaceSlug: ctx.space.slug,
    ws,
    wsId: ctx.wsId,
  };

  return (
    <div className="flex min-h-full w-full">
      <aside
        aria-label={t('sidebar_label')}
        className="hidden w-60 shrink-0 border-e lg:block"
      >
        <div className="sticky top-0 max-h-dvh space-y-3 overflow-y-auto p-3">
          <div className="space-y-1.5 px-1">
            <Link
              className="block truncate font-semibold hover:underline"
              href={href.space(ctx.space.slug)}
            >
              {ctx.space.title}
            </Link>
            <WikiVisibilityBadge visibility={ctx.space.visibility} />
          </div>
          <WikiSpaceTree {...tree} />
          {ctx.access.canEdit && (
            <Button
              asChild
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="w-full justify-start gap-2"
              size="sm"
              variant="ghost"
            >
              <Link href={href.create(ctx.space.slug)}>
                <Plus aria-hidden className="size-4" />
                {t('new_page')}
              </Link>
            </Button>
          )}
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 border-b px-4 py-2 lg:hidden">
          <WikiSpaceDrawer {...tree} spaceTitle={ctx.space.title} />
          <span className="truncate font-medium text-sm">
            {ctx.space.title}
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}
