import { Switch } from '@tuturuuu/ui/switch';
import { EXPERIMENTS, hideTab, OPTIONAL_TABS, setExperiment, useExperiments, useHiddenTabs } from '../experiments';
import { useI18n } from '../i18n';
import { setSidebarLayout, SIDEBAR_DEFAULT, type SidebarMode, useSidebarLayout } from '../lib/sidebar-layout';
import { Button } from '@tuturuuu/ui/button';
import { SettingsRow, SettingsSection } from './settings-section';
import { isMac } from './sidebar-parts';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const MODES: SidebarMode[] = ['expanded', 'collapsed', 'hover'];
const LABELS = {
  explorer: 'nav.explorer', graph: 'nav.graph', tasks: 'nav.desktopTasks', notes: 'nav.desktopNotes',
  calendar: 'nav.desktopCalendar', chat: 'chat.title',
} as const;

/** Every page the sidebar can show, with a switch each. */
export function PagesSettings() {
  const { t } = useI18n();
  const hidden = useHiddenTabs();
  const chosen = useExperiments();
  const row = (page: keyof typeof LABELS, on: boolean, set: (on: boolean) => void) => (
    <SettingsRow key={page} label={t(LABELS[page])} hint={t(`pages.${page}`)}>
      <Switch aria-label={t(LABELS[page])} checked={on} onCheckedChange={set} />
    </SettingsRow>
  );
  return (
    <SettingsSection id="pages" title={t('pages.title')} description={t('pages.hint')}>
      {OPTIONAL_TABS.map((page) => row(page, !hidden.has(page), (on) => hideTab(page, !on)))}
      {EXPERIMENTS.map((page) => row(page, chosen.has(page), (on) => setExperiment(page, on)))}
    </SettingsSection>
  );
}

/** How the sidebar opens and how wide it is. */
export function SidebarSettings() {
  const { t } = useI18n();
  const { mode, width } = useSidebarLayout();
  return (
    <SettingsSection id="sidebar" title={t('sidebar.set.mode')}>
      <SettingsRow label={t('sidebar.set.opens')} hint={t('sidebar.set.modeHint', { keys: isMac() ? '⌘B' : 'Ctrl B' })}>
        <Select value={mode} onValueChange={(value) => setSidebarLayout({ mode: value as SidebarMode })}>
          <SelectTrigger className="w-56" aria-label={t('sidebar.set.opens')}><SelectValue /></SelectTrigger>
          <SelectContent>{MODES.map((item) => <SelectItem key={item} value={item}>{t(`sidebar.mode.${item}`)}</SelectItem>)}</SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label={t('sidebar.set.width')} hint={t('sidebar.set.widthHint')}>
        <span className="text-muted-foreground text-sm tabular-nums">{width} px</span>
        <Button size="sm" variant="outline" disabled={width === SIDEBAR_DEFAULT} onClick={() => setSidebarLayout({ width: SIDEBAR_DEFAULT })}>{t('sidebar.set.reset')}</Button>
      </SettingsRow>
    </SettingsSection>
  );
}
