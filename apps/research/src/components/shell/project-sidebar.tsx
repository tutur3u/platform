import { Link } from '@tanstack/react-router';
import { ChevronsUpDown, LayoutGrid } from '@tuturuuu/icons';
import { useCopy } from '../../i18n';
import {
  PROJECT_ICON,
  RESEARCH_TASKS,
  researchProjectNavigation,
  TASK_ROUTES,
} from '../../navigation';

export interface ProjectShellParams {
  locale: string;
  wsId: string;
  projectId: string;
}

const itemClass =
  'flex min-h-10 items-center gap-3 rounded-full px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[status=active]:bg-card data-[status=active]:text-foreground data-[status=active]:shadow-sm';

/** Desktop sidebar: project picker, the task list, then All projects. */
export function ProjectSidebar({
  params,
  projectName,
  reviewCount,
}: {
  params: ProjectShellParams;
  projectName: string;
  reviewCount: number;
}) {
  const { m, locale } = useCopy();
  const items = researchProjectNavigation(
    params.locale,
    params.wsId,
    params.projectId
  );

  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 bg-secondary p-3 md:flex">
      <Link
        to="/$locale/$wsId"
        params={{ locale: params.locale, wsId: params.wsId }}
        className="mb-3 flex items-center gap-3 rounded-2xl bg-card p-2 text-left shadow-sm transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-dynamic-teal/15 text-dynamic-teal">
          <PROJECT_ICON aria-hidden className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold text-sm">{projectName}</span>
          <span className="truncate text-muted-foreground text-xs">
            {m.nav.project_kind}
          </span>
        </span>
        <ChevronsUpDown aria-hidden className="size-4 text-muted-foreground" />
      </Link>
      <nav aria-label={m.nav.main} className="flex flex-col gap-0.5">
        {RESEARCH_TASKS.map((id) => {
          const item = items.find((entry) => entry.id === id);
          if (!item) return null;
          const Icon = item.icon;
          return (
            <Link
              key={id}
              to={TASK_ROUTES[id]}
              params={params}
              className={itemClass}
              activeProps={{ 'aria-current': 'page' }}
            >
              <Icon aria-hidden className="size-4.5 shrink-0" />
              <span className="flex-1 truncate">{m.nav[item.label]}</span>
              {id === 'review' && reviewCount > 0 ? (
                <span className="font-semibold text-xs tabular-nums">
                  {new Intl.NumberFormat(locale).format(reviewCount)}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
      <div className="flex-1" />
      <Link
        to="/$locale/$wsId"
        params={{ locale: params.locale, wsId: params.wsId }}
        activeOptions={{ exact: true }}
        className={itemClass}
      >
        <LayoutGrid aria-hidden className="size-4.5 shrink-0" />
        <span className="truncate">{m.nav.all_projects}</span>
      </Link>
    </aside>
  );
}
