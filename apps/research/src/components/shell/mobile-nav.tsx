import { Link, useMatchRoute } from '@tanstack/react-router';
import { Ellipsis, LayoutGrid } from '@tuturuuu/icons';
import {
  MobileDock,
  type MobileDockItem,
} from '@tuturuuu/ui/custom/mobile-shell/mobile-dock';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@tuturuuu/ui/sheet';
import { useState } from 'react';
import { useCopy } from '../../i18n';
import {
  DOCK_TASKS,
  RESEARCH_TASKS,
  researchProjectNavigation,
  TASK_ROUTES,
} from '../../navigation';
import type { ProjectShellParams } from './project-sidebar';

const moreItemClass =
  'flex min-h-[var(--sorbet-touch-target,44px)] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring data-[status=active]:bg-accent';

/**
 * Phone top bar: the destination title and its actions, no Back button.
 * Browser history owns Back on the web.
 */
export function MobileTopBar({
  title,
  actions,
}: {
  title: string;
  actions?: React.ReactNode;
}) {
  return (
    <header
      data-slot="mobile-top-bar"
      className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur md:hidden"
    >
      <h1 className="min-w-0 flex-1 truncate font-semibold text-lg">{title}</h1>
      {actions}
    </header>
  );
}

/** Phone dock: four task destinations plus More for the rest. */
export function ProjectMobileDock({
  params,
  reviewCount,
}: {
  params: ProjectShellParams;
  reviewCount: number;
}) {
  const { m, f, locale } = useCopy();
  const matchRoute = useMatchRoute();
  const [moreOpen, setMoreOpen] = useState(false);
  const items = researchProjectNavigation(
    params.locale,
    params.wsId,
    params.projectId
  );
  const byId = new Map(items.map((item) => [item.id, item]));
  const isActive = (id: (typeof RESEARCH_TASKS)[number]) =>
    Boolean(matchRoute({ to: TASK_ROUTES[id], params, fuzzy: true }));
  const moreTasks = RESEARCH_TASKS.filter((id) => !DOCK_TASKS.includes(id));

  const dockItems: MobileDockItem[] = [
    ...DOCK_TASKS.flatMap((id) => {
      const item = byId.get(id);
      if (!item) return [];
      const Icon = item.icon;
      const count = id === 'review' ? reviewCount : 0;
      return [
        {
          key: id,
          label:
            count > 0 ? f(m.nav.review_count, { count }) : m.nav[item.label],
          icon:
            count > 0 ? (
              <span className="relative inline-flex">
                <Icon />
                <span
                  aria-hidden
                  className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-primary px-1 text-center font-bold text-primary-foreground text-xs leading-4 tabular-nums"
                >
                  {count > 99
                    ? '99+'
                    : new Intl.NumberFormat(locale).format(count)}
                </span>
              </span>
            ) : (
              <Icon />
            ),
          href: id,
          active: !moreOpen && isActive(id),
        },
      ];
    }),
    {
      key: 'more',
      label: m.nav.more,
      icon: <Ellipsis />,
      active: moreOpen || moreTasks.some(isActive),
      onSelect: () => setMoreOpen((open) => !open),
    },
  ];

  return (
    <>
      <MobileDock
        label={m.nav.main}
        items={dockItems}
        renderLink={({ href, ...props }) => (
          <Link
            to={TASK_ROUTES[href as keyof typeof TASK_ROUTES]}
            params={params}
            {...props}
          />
        )}
      />
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl pb-8">
          <SheetHeader>
            <SheetTitle>{m.nav.more}</SheetTitle>
          </SheetHeader>
          <nav aria-label={m.nav.more} className="flex flex-col gap-1 px-4">
            {moreTasks.map((id) => {
              const item = byId.get(id);
              if (!item) return null;
              const Icon = item.icon;
              return (
                <Link
                  key={id}
                  to={TASK_ROUTES[id]}
                  params={params}
                  onClick={() => setMoreOpen(false)}
                  className={moreItemClass}
                >
                  <Icon aria-hidden className="size-5 shrink-0" />
                  {m.nav[item.label]}
                </Link>
              );
            })}
            <Link
              to="/$locale/$wsId"
              params={{ locale: params.locale, wsId: params.wsId }}
              onClick={() => setMoreOpen(false)}
              className={moreItemClass}
            >
              <LayoutGrid aria-hidden className="size-5 shrink-0" />
              {m.nav.all_projects}
            </Link>
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
}
