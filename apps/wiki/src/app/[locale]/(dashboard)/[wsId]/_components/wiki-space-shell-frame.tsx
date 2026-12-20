'use client';

import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { guardWikiLinkClick } from '@tuturuuu/ui/wiki/wiki-unsaved-guard';
import { WikiVisibilityBadge } from '@tuturuuu/ui/wiki/wiki-visibility-badge';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Link, useRouter } from '@/i18n/routing';
import { wikiHref } from '../_lib/routes';
import {
  type WikiSpaceSidebarData,
  useWikiSpaceSidebar,
  WikiSpaceSidebarSync,
} from './wiki-space-context';
import { WikiSpaceDrawer } from './wiki-space-drawer';
import { WikiSpaceTree } from './wiki-space-tree';

export function WikiSpaceShellFrame({
  data,
  ws,
  activePath,
  children,
}: {
  data: WikiSpaceSidebarData;
  ws: string;
  activePath?: string;
  children: ReactNode;
}) {
  const { hasPersistentShell } = useWikiSpaceSidebar();
  const router = useRouter();
  const t = useTranslations('wiki.space');

  // Inside the persistent satellite layout, the shared sidebar already renders
  // the space selector, page tree, New page button and mobile drawer.
  if (hasPersistentShell) {
    return (
      <>
        <WikiSpaceSidebarSync activePath={activePath} data={data} />
        <div className="min-w-0 flex-1">{children}</div>
      </>
    );
  }

  const href = wikiHref(ws);
  const tree = {
    activePath,
    canEdit: data.canEdit,
    pages: data.pages,
    spaceSlug: data.space.slug,
    ws,
    wsId: data.wsId,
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
              href={href.space(data.space.slug)}
              onClick={(event) => {
                guardWikiLinkClick(event, () =>
                  router.push(href.space(data.space.slug))
                );
              }}
            >
              {data.space.title}
            </Link>
            <WikiVisibilityBadge visibility={data.space.visibility} />
          </div>
          <WikiSpaceTree {...tree} />
          {data.canEdit && (
            <Button
              asChild
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="w-full justify-start gap-2"
              size="sm"
              variant="ghost"
            >
              <Link
                href={href.create(data.space.slug)}
                onClick={(event) => {
                  guardWikiLinkClick(event, () =>
                    router.push(href.create(data.space.slug))
                  );
                }}
              >
                <Plus aria-hidden className="size-4" />
                {t('new_page')}
              </Link>
            </Button>
          )}
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 border-b px-4 py-2 lg:hidden">
          <WikiSpaceDrawer {...tree} spaceTitle={data.space.title} />
          <span className="truncate font-medium text-sm">
            {data.space.title}
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}
