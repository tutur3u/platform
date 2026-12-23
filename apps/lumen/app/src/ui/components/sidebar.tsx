import { Link, useRouterState } from '@tanstack/react-router';
import { Calendar, Database, House, ListChecks, MessageSquare, NotebookText, Search, Settings, Waypoints } from '@tuturuuu/icons/lucide';
import { type Experiment, type OptionalTab, useExperiments, useHiddenTabs } from '../experiments';
import { useI18n } from '../i18n';
import { ProjectSwitcher, RailProject } from './project-switcher';
import { SidebarAction, isMac, RailTip, rowActive, rowColumns, rowGrid, rowInteractive, SidebarHeader, slotIcon } from './sidebar-parts';
import { LumenLogo } from './lumen-logo';
import { JobSign } from './model-job';

export const SIDEBAR_LINKS = [
  { to: '/home', icon: House, label: 'nav.home' },
  { to: '/explorer', icon: Database, label: 'nav.explorer', tab: 'explorer' },
  { to: '/graph', icon: Waypoints, label: 'nav.graph', tab: 'graph' },
  { to: '/chat', icon: MessageSquare, label: 'chat.title', experiment: 'chat' },
  { to: '/tasks', icon: ListChecks, label: 'nav.desktopTasks', experiment: 'tasks' },
  { to: '/notes', icon: NotebookText, label: 'nav.desktopNotes', experiment: 'notes' },
  { to: '/calendar', icon: Calendar, label: 'nav.desktopCalendar', experiment: 'calendar' },
] as const satisfies readonly { to: string; icon: unknown; label: string; experiment?: Experiment; tab?: OptionalTab }[];

/** Only what is switched on in Settings, General, Pages. */
export function useSidebarLinks() {
  const experiments = useExperiments();
  const hidden = useHiddenTabs();
  return SIDEBAR_LINKS.filter((link) => 'experiment' in link ? experiments.has(link.experiment)
    : !('tab' in link) || !hidden.has(link.tab));
}

/** The app's navigation; `compact` is the collapsed rail, icons only. */
export function Sidebar({
  compact = false,
  onNavigate,
  onSettings,
  onOpenPalette,
}: {
  compact?: boolean;
  onNavigate: () => void;
  onSettings: () => void;
  onOpenPalette: () => void;
}) {
  const { t } = useI18n();
  const shown = useSidebarLinks();
  const collectionPage = useRouterState({ select: ({ location }) => location.pathname.startsWith('/c/') });
  const shortcut = isMac() ? '⌘K' : 'Ctrl K';
  const row = `${rowGrid} ${rowColumns(compact)} ${rowInteractive}`;
  return (
    <nav className="sidebar flex h-full flex-col gap-3 p-3" aria-label={t('nav.collections')}>
      <SidebarHeader
        compact={compact}
        mark={<LumenLogo />}
        title="Lumen"
        actions={<ProjectSwitcher onNavigate={onNavigate} />}
      />
      <div className="min-h-0 space-y-0.5 overflow-y-auto">
        <SidebarAction compact={compact} label={t('sidebar.search')} aria-label={t('palette.open')} shortcut={shortcut} aria-keyshortcuts="Meta+K Control+K" onClick={onOpenPalette}>
          <Search className={slotIcon} aria-hidden="true" />
        </SidebarAction>
        {shown.map(({ to, icon: Icon, label }) => {
          const forced = to === '/explorer' && collectionPage;
          return (
            <RailTip key={to} compact={compact} label={t(label)}>
              <Link
                to={to}
                className={forced ? `${row} ${rowActive}` : row}
                aria-current={forced ? 'page' : undefined}
                aria-label={compact ? t(label) : undefined}
                activeProps={{ className: rowActive, 'aria-current': 'page' }}
                onClick={onNavigate}
              >
                <Icon className={slotIcon} aria-hidden="true" />
                {!compact && <span className="truncate">{t(label)}</span>}
              </Link>
            </RailTip>
          );
        })}
      </div>
      <div className="mt-auto space-y-0.5">
        <JobSign compact={compact} onOpen={onNavigate} />
        <RailProject compact={compact} onNavigate={onNavigate} />
        <RailTip compact={compact} label={t('nav.settings')}>
          <button type="button" className={row} onClick={onSettings} aria-haspopup="dialog" aria-label={t('nav.settings')}>
            <Settings className={slotIcon} aria-hidden="true" />
            {!compact && <span className="truncate">{t('nav.settings')}</span>}
          </button>
        </RailTip>
      </div>
    </nav>
  );
}
