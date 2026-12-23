'use client';

import { Ellipsis, LayoutGrid } from '@tuturuuu/icons';
import { Nav } from '@tuturuuu/ui/custom/nav';
import { isNavLinkActive } from '@tuturuuu/ui/custom/nav-link-matching';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import {
  SidebarNavigationItemContent,
  satelliteNavigationItemClass,
} from '@tuturuuu/ui/custom/satellite-navigation';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { lazy, Suspense } from 'react';
import { useTasksHref } from '../tasks-route-context';

const DesktopTaskBoards = lazy(() =>
  import('./desktop-task-boards').then((module) => ({
    default: module.DesktopTaskBoards,
  }))
);

/** The pages people open every day, named by the end of their address. */
const EVERYDAY = ['/tasks', '/cycles', '/progress', '/goals'];

/**
 * The everyday links, then the open page if it is another one. The rest goes
 * into "More", so a link added later is never lost.
 */
function sortLinks(links: (NavLink | null)[], slug: string, pathname: string) {
  const usable = links.filter(
    (link): link is NavLink => !!link?.href && !link.disabled
  );
  const everyday = usable.filter(({ href }) =>
    EVERYDAY.some((page) => href === `/${slug}${page}`)
  );
  const others = usable.filter((link) => !everyday.includes(link));
  return {
    more: others,
    shown: [
      ...everyday,
      ...others.filter((link) => isNavLinkActive(link, pathname)),
    ],
  };
}

export interface DesktopTasksNavigationProps {
  isCollapsed: boolean;
  links: (NavLink | null)[];
  onNavigate?: () => void;
  workspaceSlug: string;
  wsId: string;
}

/**
 * The Tasks sidebar in the desktop app: the everyday pages, "More" for the
 * others, and the workspace's boards. Links the user may not open come
 * disabled and are left out, as on the website; this decides no access.
 */
export function DesktopTasksNavigation({
  isCollapsed,
  links,
  onNavigate,
  workspaceSlug,
  wsId,
}: DesktopTasksNavigationProps) {
  const t = useTranslations('sidebar_tabs');
  const pathname = usePathname() ?? '';
  const tasksHref = useTasksHref();
  const boardsHref = `/${workspaceSlug}${tasksHref('/boards')}`;
  const { more, shown } = sortLinks(links, workspaceSlug, pathname);

  const pages = shown.map((link) =>
    link.href === `/${workspaceSlug}/tasks`
      ? {
          ...link,
          // The boards have their own rows here.
          aliases: link.aliases?.filter((path) => !path.startsWith(boardsHref)),
          title: t('my_tasks'),
        }
      : link
  );
  if (isCollapsed)
    pages.push({
      href: boardsHref,
      icon: <LayoutGrid className="h-4 w-4" />,
      title: t('boards'),
    });

  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        aria-label={isCollapsed ? t('more') : undefined}
        className={satelliteNavigationItemClass({ isCollapsed })}
        type="button"
      >
        <SidebarNavigationItemContent
          icon={<Ellipsis className="h-4 w-4" />}
          isCollapsed={isCollapsed}
          title={t('more')}
        />
      </button>
    </DropdownMenuTrigger>
  );

  return (
    <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto">
      <Nav
        className="-mb-1.5"
        isCollapsed={isCollapsed}
        links={pages}
        onClick={() => onNavigate?.()}
        onSubMenuClick={() => {}}
        wsId={wsId}
      />
      {more.length > 0 && (
        <div className="px-2 pb-2">
          <DropdownMenu modal={false}>
            {isCollapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>{trigger}</TooltipTrigger>
                <TooltipContent side="right">{t('more')}</TooltipContent>
              </Tooltip>
            ) : (
              trigger
            )}
            <DropdownMenuContent
              align="start"
              className="min-w-52"
              side="right"
            >
              {more.map((link) => (
                <DropdownMenuItem asChild key={link.href}>
                  <Link
                    href={link.href ?? ''}
                    onClick={onNavigate}
                    prefetch={false}
                  >
                    {link.icon}
                    {link.title}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {!isCollapsed && (
        <Suspense fallback={null}>
          <DesktopTaskBoards
            onNavigate={onNavigate}
            workspaceSlug={workspaceSlug}
            wsId={wsId}
          />
        </Suspense>
      )}
    </div>
  );
}
