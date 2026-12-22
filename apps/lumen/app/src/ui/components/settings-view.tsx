import { ReadingSettings } from './reading-settings';
import { isDefaultCollection } from '../../domain/templates';
import type { Collection } from '../types';
import { Pencil, Plus } from '@tuturuuu/icons/lucide';
import { RetentionSettings } from './retention-settings';
import { Button } from '@tuturuuu/ui/button';
import { useSettingsNavigation, type SettingsTab } from '../settings-navigation';
import { SettingsShell } from './settings-shell';
import { AboutLumen } from './about-lumen';
import { useGuide } from './guide-provider';
import { DatasetDialog } from './dataset-dialog';
import { CollectionIcon } from './collection-icon';
import { useQuery } from '@tanstack/react-query';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { lazy, Suspense, useState } from 'react';

import { LANGUAGES, type Language, useI18n } from '../i18n';
import { collectionsQuery, metaQuery } from '../queries';
import { ThemeSettings } from './theme-settings';
import { ConversationSettings } from './conversation-settings';
import { LearningSettings } from './learning-settings';
import { VoiceSettings } from './voice-settings';
import { BudgetSettings } from './budget-settings';
import { KeysSection } from './keys-section';
import { LocalProvidersSection } from './local-providers-section';
import { toast } from '@tuturuuu/ui/sonner';
import { useDensity, useSaveSettings } from '../settings-api';
import { DataSection } from './settings-data';
import { EmbeddingsSection } from './settings-embeddings';
import { DefaultsSection, PrivacySection } from './settings-defaults';
import { SettingsRow, SettingsSection } from './settings-section';
import { ShortcutsSection, UpdatesSection } from './settings-updates';

const RetrievalSettings = lazy(() => import('./retrieval-settings'));

export function SettingsView({ tab, onTabChange, onClose }: {
  tab?: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
}) {
  const meta = useQuery(metaQuery);
  return (
    <SettingsShell tab={tab} onTabChange={onTabChange} onClose={onClose}>
      {tab === 'general' && <GeneralSettings />}
      {tab === 'models' && <>{meta.data?.features.includes('keys') && <KeysSection />}<DefaultsSection /></>}
      {tab === 'budget' && <BudgetSettings />}
      {tab === 'conversation' && <><ConversationSettings /><LearningSettings /></>}
      {tab === 'retrieval' && <Suspense fallback={<progress className="w-full" />}><RetrievalSettings /></Suspense>}
      {tab === 'voice' && <VoiceSettings />}
      {tab === 'local' && <><EmbeddingsSection /><LocalProvidersSection /></>}
      {tab === 'datasets' && <DatasetsSettings />}
      {tab === 'data' && <><DataSection /><RetentionSettings /><PrivacySection /></>}
      {tab === 'updates' && <UpdatesSection />}
      {tab === 'about' && <AboutLumen />}
    </SettingsShell>
  );
}

function GeneralSettings() {
  const { t, language, setLanguage, errorMessage } = useI18n();
  const density = useDensity();
  const save = useSaveSettings();
  return (
    <>
      <ThemeSettings />
      <SettingsSection title={t('settings.languageDensity')}>
        <SettingsRow label={t('settings.language')}>
          <Select value={language} onValueChange={(value) => setLanguage(value as Language)}>
            <SelectTrigger className="w-44" aria-label={t('settings.language')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>
        <SettingsRow label={t('settings.density')}>
          <Select
            value={density}
            onValueChange={(value) =>
              void save.mutateAsync({ 'ui.density': value as 'comfortable' | 'compact' }).catch((error) => toast.error(errorMessage(error)))
            }
          >
            <SelectTrigger className="w-44" aria-label={t('settings.density')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="comfortable">{t('settings.comfortable')}</SelectItem>
              <SelectItem value="compact">{t('settings.compact')}</SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>
      </SettingsSection>
      <ReadingSettings />
      <ShortcutsSection />
    </>
  );
}

function DatasetsSettings() {
  const { t, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Collection>();
  const guide = useGuide();
  const settings = useSettingsNavigation();
  return (
    <SettingsSection title={t('nav.collections')}>
      <div className="flex justify-end gap-2 p-3">
        <Button variant="outline" size="sm" onClick={() => { settings.close(); guide.setup(); }}>{t('guide.setup')}</Button>
        <Button size="sm" onClick={() => setCreating(true)}><Plus aria-hidden="true" />{t('nav.newDataset')}</Button>
      </div>
      {collections.data?.map((collection) => (
        <SettingsRow key={collection.id} label={
          <span className="flex min-w-0 items-center gap-2">
            <CollectionIcon collection={collection} className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate" title={collectionName(collection)}>{collectionName(collection)}</span>
          </span>
        }>
          <span className="text-muted-foreground text-sm tabular-nums">{collection.count}</span>
          {collection.kind === 'dataset' && !isDefaultCollection(collection.id) && (
            <Button variant="ghost" size="sm" aria-label={[t('dataset.editTitle'), collectionName(collection)].join(' · ')} onClick={() => setEditing(collection)}>
              <Pencil aria-hidden="true" />{t('dataset.editTitle')}
            </Button>
          )}
        </SettingsRow>
      ))}
      {editing && <DatasetDialog collection={editing} open onOpenChange={(open) => { if (!open) setEditing(undefined); }} />}
      <DatasetDialog open={creating} onOpenChange={setCreating} />
    </SettingsSection>
  );
}
