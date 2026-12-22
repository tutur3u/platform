import { Link, useRouterState } from '@tanstack/react-router';
import { Brain, Calendar, ChartNoAxesCombined, CircleHelp, Database, ListChecks, MessageSquare, NotebookText, ScrollText, Search, Settings, Wallet, Waypoints } from '@tuturuuu/icons/lucide';
import { useI18n } from '../i18n';
import { ProjectSwitcher } from './project-switcher';
import { DocumentationLink } from './documentation-link';
import { SidebarAction, isMac, RailTip, rowActive, rowColumns, rowGrid, rowInteractive, SidebarHeader, SidebarModeMenu, slotIcon } from './sidebar-parts';
import { LumenLogo } from './lumen-logo';

const links = [
  { to: '/data', icon: Database, label: 'data.title' },
  { to: '/tasks', icon: ListChecks, label: 'nav.desktopTasks' },
  { to: '/notes', icon: NotebookText, label: 'nav.desktopNotes' },
  { to: '/calendar', icon: Calendar, label: 'nav.desktopCalendar' },
  { to: '/finance', icon: Wallet, label: 'nav.desktopFinance' },
  { to: '/chat', icon: MessageSquare, label: 'chat.title' },
  { to: '/studio', icon: Brain, label: 'studio.title' },
  { to: '/graph', icon: Waypoints, label: 'nav.graph' },
  { to: '/insights', icon: ChartNoAxesCombined, label: 'insights.title' },
  { to: '/logs', icon: ScrollText, label: 'nav.logs' },
] as const;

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
  const collectionPage = useRouterState({ select: ({ location }) => location.pathname.startsWith('/c/') });
  const shortcut = isMac() ? '⌘K' : 'Ctrl K';
  const row = `${rowGrid} ${rowColumns(compact)} ${rowInteractive}`;
  return (
    <nav className="sidebar flex h-full flex-col gap-3 p-3" aria-label={t('nav.collections')}>
      <SidebarHeader
        compact={compact}
        mark={<LumenLogo />}
        title="Lumen"
        actions={<DocumentationLink iconOnly className="size-7" />}
      />
      <ProjectSwitcher compact={compact} />
      <div className="min-h-0 space-y-0.5 overflow-y-auto">
        <SidebarAction compact={compact} label={t('sidebar.search')} aria-label={t('palette.open')} shortcut={shortcut} aria-keyshortcuts="Meta+K Control+K" onClick={onOpenPalette}>
          <Search className={slotIcon} aria-hidden="true" />
        </SidebarAction>
        {links.map(({ to, icon: Icon, label }) => {
          const forced = to === '/data' && collectionPage;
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
        <RailTip compact={compact} label={t('guide.title')}>
          <Link
            to="/guide"
            className={row}
            aria-label={compact ? t('guide.title') : undefined}
            activeProps={{ className: rowActive, 'aria-current': 'page' }}
            onClick={onNavigate}
          >
            <CircleHelp className={slotIcon} aria-hidden="true" />
            {!compact && <span className="truncate">{t('guide.title')}</span>}
          </Link>
        </RailTip>
        <RailTip compact={compact} label={t('nav.settings')}>
          <button type="button" className={row} onClick={onSettings} aria-haspopup="dialog" aria-label={t('nav.settings')}>
            <Settings className={slotIcon} aria-hidden="true" />
            {!compact && <span className="truncate">{t('nav.settings')}</span>}
          </button>
        </RailTip>
        <SidebarModeMenu compact={compact} />
      </div>
    </nav>
  );
}
