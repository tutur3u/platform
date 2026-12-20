'use client';

import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { BookOpen, Plus } from '@tuturuuu/icons';
import type { WikiSpaceSummary } from '@tuturuuu/internal-api/wiki';
import {
  SidebarStructure,
  type SidebarStructureProps,
} from '@tuturuuu/satellite/sidebar-structure';
import { fetchSatelliteWorkspaces } from '@tuturuuu/satellite/workspace-actions';
import { Button } from '@tuturuuu/ui/button';
import { WorkspaceSelect } from '@tuturuuu/ui/custom/workspace-select';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import {
  guardWikiLinkClick,
  guardWikiNavigation,
} from '@tuturuuu/ui/wiki/wiki-unsaved-guard';
import { WikiVisibilityBadge } from '@tuturuuu/ui/wiki/wiki-visibility-badge';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect } from 'react';
import { TTR_URL } from '@/constants/common';
import { Link, usePathname, useRouter } from '@/i18n/routing';
import { parseWikiLocation, wikiHref } from '../_lib/routes';
import { wikiClient, wikiKeys } from './wiki-queries';
import {
  useWikiSpaceSidebar,
  WikiSpaceSidebarProvider,
} from './wiki-space-context';
import { type WikiTreePage, WikiSpaceTree } from './wiki-space-tree';

const ALL_SPACES_VALUE = '__all__';

/**
 * Tracks the last actor that populated Wiki queries on a shared QueryClient so
 * an actor replacement clears previous-actor queries synchronously before the
 * incoming actor's first React render.
 */
const lastWikiActorByClient = new WeakMap<QueryClient, string>();

export interface WikiWorkspaceShellProps extends Pick<
  SidebarStructureProps,
  | 'actions'
  | 'defaultCollapsed'
  | 'notificationPopover'
  | 'userPopover'
  | 'workspace'
> {
  actorId?: string;
  children: ReactNode;
  initialSpaces: WikiSpaceSummary[];
  ws: string;
  wsId: string;
}

function WikiSidebarContent({
  actorId,
  ws,
  wsId,
  initialSpaces,
  onNavigate,
}: {
  actorId: string;
  ws: string;
  wsId: string;
  initialSpaces: WikiSpaceSummary[];
  onNavigate?: () => void;
}) {
  const t = useTranslations('wiki.space');
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const href = wikiHref(ws);
  const client = wikiClient(wsId);
  const actorScope = useWorkspaceActor();
  const { spaceSlug, activePath: routeActivePath } = parseWikiLocation(
    pathname,
    ws
  );
  const { getActivePath, getSpaceData } = useWikiSpaceSidebar();
  const activePath =
    routeActivePath ?? (spaceSlug ? getActivePath(spaceSlug) : undefined);

  const spacesQuery = useQuery({
    queryKey: wikiKeys.spaces(wsId, actorId),
    queryFn: () => {
      actorScope?.assertActive();
      return client.listSpaces().then((data) => data.spaces);
    },
    initialData: initialSpaces,
    staleTime: 30_000,
  });
  const spaces = spacesQuery.data ?? initialSpaces;
  const synced = spaceSlug ? getSpaceData(spaceSlug) : null;

  const spaceQuery = useQuery({
    queryKey: wikiKeys.space(wsId, spaceSlug ?? '', actorId),
    queryFn: () => {
      actorScope?.assertActive();
      return client.getSpace(spaceSlug!);
    },
    enabled: Boolean(spaceSlug) && !synced,
    staleTime: 30_000,
  });

  const activeSpace =
    synced?.space ??
    spaceQuery.data?.space ??
    spaces.find((item) => item.slug === spaceSlug);
  const pages: WikiTreePage[] = synced
    ? synced.pages
    : (spaceQuery.data?.pages ?? []).map(
        ({ id, path, title, position, revision }) => ({
          id,
          path,
          title,
          position,
          revision,
        })
      );
  const canEdit =
    synced?.canEdit ?? spaceQuery.data?.space.access.canEdit ?? false;

  const selectorValue = spaceSlug ?? ALL_SPACES_VALUE;
  const knownSlugs = new Set(spaces.map((item) => item.slug));

  return (
    <div
      className="flex min-h-0 flex-1 flex-col border-t pt-2"
      data-testid="wiki-shared-sidebar"
    >
      <div className="shrink-0 space-y-2 px-2 pb-2">
        <Select
          onValueChange={(next) => {
            const target =
              next === ALL_SPACES_VALUE ? href.base : href.space(next);
            guardWikiNavigation(() => {
              onNavigate?.();
              router.push(target);
            });
          }}
          value={selectorValue}
        >
          <SelectTrigger
            aria-label={t('space_selector_label')}
            className="h-8 w-full"
            data-testid="wiki-space-selector"
          >
            <SelectValue placeholder={t('select_space')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_SPACES_VALUE}>{t('all_spaces')}</SelectItem>
            {spaces.map((space) => (
              <SelectItem key={space.slug} value={space.slug}>
                {space.title}
              </SelectItem>
            ))}
            {spaceSlug && activeSpace && !knownSlugs.has(spaceSlug) && (
              <SelectItem value={spaceSlug}>{activeSpace.title}</SelectItem>
            )}
          </SelectContent>
        </Select>
        {activeSpace && (
          <div className="flex items-center justify-between gap-2 px-1">
            <Link
              className="truncate font-medium text-muted-foreground text-xs hover:text-foreground hover:underline"
              href={href.space(activeSpace.slug)}
              onClick={(event) => {
                const target = href.space(activeSpace.slug);
                if (
                  guardWikiLinkClick(event, () => {
                    onNavigate?.();
                    router.push(target);
                  })
                ) {
                  onNavigate?.();
                }
              }}
            >
              {activeSpace.title}
            </Link>
            <WikiVisibilityBadge visibility={activeSpace.visibility} />
          </div>
        )}
      </div>
      {spaceSlug && (
        <>
          <div
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
            data-testid="wiki-sidebar-tree-scroll"
          >
            <WikiSpaceTree
              key={spaceSlug}
              activePath={activePath}
              canEdit={canEdit}
              onNavigate={onNavigate}
              pages={pages}
              spaceSlug={spaceSlug}
              ws={ws}
              wsId={wsId}
            />
          </div>
          {canEdit && (
            <div className="shrink-0 border-t p-2">
              <Button
                asChild
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="w-full justify-start gap-2"
                size="sm"
                variant="ghost"
              >
                <Link
                  href={href.create(spaceSlug)}
                  onClick={(event) => {
                    const target = href.create(spaceSlug);
                    if (
                      guardWikiLinkClick(event, () => {
                        onNavigate?.();
                        router.push(target);
                      })
                    ) {
                      onNavigate?.();
                    }
                  }}
                >
                  <Plus aria-hidden className="size-4" />
                  {t('new_page')}
                </Link>
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function WikiWorkspaceShell({
  actorId,
  actions,
  children,
  defaultCollapsed,
  initialSpaces,
  notificationPopover,
  userPopover,
  workspace,
  ws,
  wsId,
}: WikiWorkspaceShellProps) {
  const tHome = useTranslations('wiki.home');
  const queryClient = useQueryClient();
  const actorScope = useWorkspaceActor();
  const propActorId = actorId?.trim() ?? '';
  const contextActorId = actorScope?.actorId?.trim() ?? '';
  const actorConflict =
    Boolean(propActorId) &&
    Boolean(contextActorId) &&
    propActorId !== contextActorId;
  const effectiveActorId = actorConflict ? '' : contextActorId || propActorId;
  const href = wikiHref(ws);

  // Clear any prior actor's Wiki cache entries synchronously before the first
  // render of the new actor (or whenever actor sources disagree) so restricted
  // space titles, pages, or descendant query data never paint.
  const previousActor = lastWikiActorByClient.get(queryClient);
  if (
    actorConflict ||
    (previousActor !== undefined && previousActor !== effectiveActorId)
  ) {
    queryClient.removeQueries({ queryKey: wikiKeys.root });
  }
  if (actorConflict) {
    lastWikiActorByClient.delete(queryClient);
  } else {
    lastWikiActorByClient.set(queryClient, effectiveActorId);
  }

  useEffect(() => {
    return () => {
      queryClient.removeQueries({ queryKey: wikiKeys.all(wsId) });
    };
  }, [effectiveActorId, wsId, queryClient]);

  // Fail closed when the layout actor prop and visibility provider disagree.
  if (actorConflict) {
    return null;
  }

  const scopeKey = `${effectiveActorId}\u0000${wsId}`;

  return (
    <WikiSpaceSidebarProvider
      key={scopeKey}
      actorId={effectiveActorId}
      wsId={wsId}
    >
      <SidebarStructure
        actions={actions}
        appHref={href.base}
        appId="wiki"
        brandHref={TTR_URL}
        defaultCollapsed={defaultCollapsed}
        links={[
          {
            title: tHome('title'),
            href: href.base,
            aliases: ws === wsId ? undefined : [`/${wsId}`],
            icon: <BookOpen className="size-4" />,
            matchExact: true,
            onBeforeNavigate: guardWikiLinkClick,
          },
        ]}
        notificationPopover={notificationPopover}
        sidebarContentAfter={({ isCollapsed, closeOnMobile }) =>
          isCollapsed ? null : (
            <WikiSidebarContent
              actorId={effectiveActorId}
              initialSpaces={initialSpaces}
              onNavigate={closeOnMobile}
              ws={ws}
              wsId={wsId}
            />
          )
        }
        upgradeExternal
        upgradeHref={`${TTR_URL}/${ws}/billing`}
        userPopover={userPopover}
        workspace={workspace}
        workspaceSelect={({ isCollapsed, standalone }) => (
          <WorkspaceSelect
            fetchWorkspaces={fetchSatelliteWorkspaces}
            hideLeading={isCollapsed}
            onBeforeNavigate={guardWikiNavigation}
            platformWorkspaceSetupUrl={TTR_URL}
            resolveNextPathname={({ nextSlug }) => `/${nextSlug}`}
            standalone={standalone}
            wsId={wsId}
          />
        )}
        wsId={wsId}
      >
        {children}
      </SidebarStructure>
    </WikiSpaceSidebarProvider>
  );
}
