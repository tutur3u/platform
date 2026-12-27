import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ListChecks, ListFilter, Plus, Waypoints, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { toast } from '@tuturuuu/ui/sonner';
import type { ReactNode } from 'react';
import type { PageRef } from '../../chat-page/types';
import { useBubble } from '../bubble';
import { useI18n } from '../i18n';
import { showPeriod } from '../lib/dates';
import { removePage, usePageShown } from '../page-context';
import { collectionsQuery } from '../queries';
import { settingsQuery, useSaveSettings } from '../settings-api';
import { CollectionIcon } from './collection-icon';
import { recordQuery } from './conversation-record';
import { Setting, type SettingIcon } from './setting-parts';
import './page-chip.css';

/**
 * The page behind the small window as a question will use it, with the name it has now. Nothing until that name is known
 * and the setting was read, so what is sent is always what was shown.
 */
export function usePageInUse(): { page: PageRef; name: string; icon: ReactNode; removed: boolean } | undefined {
  const { t, language, collectionName } = useI18n();
  const { page, removed } = usePageShown();
  const { open } = useBubble();
  const on = useQuery(settingsQuery).data?.values['chat.page'] === true;
  const collections = useQuery(collectionsQuery).data;
  const id = page?.kind === 'record' ? page.id : undefined;
  const record = useQuery({ ...recordQuery(id ?? ''), enabled: on && open && Boolean(id), staleTime: 30_000, retry: false });
  if (!on || !page) return undefined;
  const count = (n: number) => n.toLocaleString(language);
  if (page.kind === 'selected') return { page, removed, name: t('page.selected', { n: count(page.of ?? page.ids.length) }), icon: <ListChecks aria-hidden="true" /> };
  if (page.kind === 'focus') return { page, removed, name: t('page.focus', { n: count(page.of ?? page.ids.length) }), icon: <Waypoints aria-hidden="true" /> };
  if (page.kind === 'calendar') return { page, removed, name: t('page.calendar', { period: showPeriod(page.from, page.to, language) }), icon: <CalendarDays aria-hidden="true" /> };
  if (page.kind === 'dataset' && page.dataset === undefined) return { page, removed, name: t(page.cut ? 'page.allCut' : 'page.all'), icon: <ListFilter aria-hidden="true" /> };
  if (page.kind === 'record' && (!record.data || record.isError || record.data.id !== page.id)) return undefined;
  const at = page.kind === 'dataset' ? page.dataset : record.data!.collectionId;
  const collection = collections?.find((item) => item.id === at);
  if (!collection) return undefined;
  const icon = <CollectionIcon collection={collection} />;
  if (page.kind === 'dataset') {
    const name = collectionName(collection);
    return { page, removed, icon, name: page.q || page.f || page.tag || page.status ? t(page.cut ? 'page.filteredCut' : 'page.filtered', { name }) : name };
  }
  return { page, removed, icon, name: String(record.data!.data[collection.fields[0]?.key ?? ''] ?? '').trim() || t('records.untitled') };
}

/** Says above the question box what of the page goes along, and takes it out with one press. */
export function PageChip({ shown }: { shown: ReturnType<typeof usePageInUse> }) {
  const { t } = useI18n();
  if (!shown) return null;
  const { name, icon, removed } = shown;
  if (removed) return (
    <div className="page-chip-row">
      <Button type="button" size="sm" variant="ghost" className="page-chip-back" onClick={() => removePage(false)}><Plus aria-hidden="true" />{t('page.use')}</Button>
    </div>
  );
  return (
    <div className="page-chip-row">
      <span className="page-chip" title={t('page.used', { name })}>
        {icon}<span className="sr-only">{t('page.used', { name: '' }).trim()} </span><span className="truncate">{name}</span>
        <button type="button" aria-label={t('page.remove')} title={t('page.remove')} onClick={() => removePage()}><X aria-hidden="true" /></button>
      </span>
    </div>
  );
}

const Mark: SettingIcon = (props) => <ListFilter {...props} />;
/** In Settings > Chat. With it off the browser sends nothing about the page, and the server would not use it. */
export function PageSetting() {
  const { t, errorMessage } = useI18n();
  const settings = useQuery(settingsQuery).data;
  const save = useSaveSettings();
  return (
    <Setting icon={Mark} label={t('page.setting')} hint={t('page.settingHint')}>
      <Switch aria-label={t('page.setting')} checked={settings?.values['chat.page'] === true} disabled={!settings || save.isPending}
        onCheckedChange={(on) => void save.mutateAsync({ 'chat.page': on }).catch((error) => toast.error(errorMessage(error)))} />
    </Setting>
  );
}
