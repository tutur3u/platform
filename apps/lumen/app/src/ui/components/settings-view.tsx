import { Loading } from './loading';
import { Languages, Rows2, Rows3, Rows4 } from '@tuturuuu/icons/lucide';
import { DateSetting, MotionSetting, OpenSetting } from './reading-settings';
import { RetentionSettings } from './retention-settings';
import type { SettingsTab } from '../settings-navigation';
import { SettingsShell } from './settings-shell';
import { useQuery } from '@tanstack/react-query';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { lazy, Suspense, useEffect } from 'react';
import { ProfileView } from '../routes/profile';
import { AboutView } from './about-view';
import { GuideView } from './guide-view';
import { insightTab, InsightsView } from './insights-view';
import { HistoryView } from './history-view';
import { ProjectSettings } from './project-settings';
import { SettingsPage } from './page';
import { PagesSettings, SidebarSettings } from './sidebar-settings';
import { MemoryPage, SkillsPage } from './studio';

import { LANGUAGES, type Language, useI18n } from '../i18n';
import { metaQuery } from '../queries';
import { WebSettings } from './web-settings';
import { WindowSetting } from './window-setting';
import { ThemeSettings } from './theme-settings';
import { ConversationSettings } from './conversation-settings';
import { AutopilotSettings } from './mind-settings';
import { ModelsSettings } from './models-settings';
import { toast } from '@tuturuuu/ui/sonner';
import { useDensity, useSaveSettings } from '../settings-api';
import { DatasetsSettings } from './datasets-settings';
import { DataSection } from './settings-data';
import { DeletedRecords } from './erase-record';
import { PrivacySection } from './settings-defaults';
import { IconChoices, Setting } from './setting-parts';
import { SettingsSection, showPart } from './settings-section';

const RetrievalSettings = lazy(() => import('./retrieval-settings'));

export function SettingsView({ tab, part, onTabChange, onClose }: {
  tab?: SettingsTab;
  part?: string;
  onTabChange: (tab: SettingsTab, part?: string) => void;
  onClose: () => void;
}) {
  const meta = useQuery(metaQuery);
  return (
    <SettingsShell tab={tab} part={part} onTabChange={onTabChange} onClose={onClose}>
      <SettingsPage>
      {tab === 'general' && <GeneralSettings part={part} />}
      {tab === 'appearance' && <AppearanceSettings />}
      {tab === 'profile' && <ProfileView />}
      {tab === 'projects' && <ProjectSettings />}
      {tab === 'insights' && <InsightsView part={part} selected={insightTab(part) ?? 'usage'} change={(next) => onTabChange('insights', next)} openLogs={() => onTabChange('logs')} openRetention={() => onTabChange('data', 'retention')} />}
      {tab === 'logs' && <HistoryView part={part} change={(next) => onTabChange('logs', next)} />}
      {tab === 'guide' && <GuideView part={part} />}
      {tab === 'about' && <AboutView part={part} />}
      {tab === 'autopilot' && <AutopilotSettings part={part} />}
      {tab === 'models' && <ModelsSettings part={part} keys={meta.data?.features.includes('keys') ?? false} />}
      {tab === 'conversation' && <ConversationSettings part={part} />}
      {tab === 'memory' && <MemoryPage part={part} />}
      {tab === 'skills' && <SkillsPage part={part} />}
      {tab === 'retrieval' && <Suspense fallback={<Loading />}><RetrievalSettings /></Suspense>}
      {tab === 'web' && <WebSettings />}
      {tab === 'datasets' && <DatasetsSettings />}
      {tab === 'data' && <><DataSection /><DeletedRecords /><RetentionSettings open={part === 'retention'} /><PrivacySection /></>}
      </SettingsPage>
    </SettingsShell>
  );
}

function GeneralSettings({ part }: { part?: string }) {
  const { t, language, setLanguage } = useI18n();
  useEffect(() => { if (part === 'pages' || part === 'sidebar') showPart(part); }, [part]);
  return (
    <>
      <SettingsSection title={t('settings.basics')}>
        <Setting icon={Languages} label={t('settings.language')}>
          <Select value={language} onValueChange={(value) => setLanguage(value as Language)}>
            <SelectTrigger className="w-56" aria-label={t('settings.language')}><SelectValue /></SelectTrigger>
            <SelectContent>{LANGUAGES.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
          </Select>
        </Setting>
        <DateSetting />
        <OpenSetting />
        <WindowSetting />
      </SettingsSection>
      <PagesSettings />
      <SidebarSettings />
    </>
  );
}

function AppearanceSettings() {
  const { t, errorMessage } = useI18n();
  const density = useDensity();
  const save = useSaveSettings();
  return (
    <>
      <ThemeSettings />
      <SettingsSection title={t('settings.spacingMotion')}>
        <Setting icon={Rows3} label={t('settings.density')}>
          <IconChoices label={t('settings.density')} value={density}
            choices={[{ value: 'comfortable', label: t('settings.comfortable'), icon: Rows2 }, { value: 'compact', label: t('settings.compact'), icon: Rows4 }]}
            onChange={(value) => void save.mutateAsync({ 'ui.density': value }).catch((error) => toast.error(errorMessage(error)))} />
        </Setting>
        <MotionSetting />
      </SettingsSection>
    </>
  );
}
