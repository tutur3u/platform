import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useI18n } from '../../i18n';
import { learningSettingsQuery } from '../../learning-api';
import { mindStatusQuery } from '../../mind-api';
import { LearningReview, MemoryInChats } from '../learning-settings';
import { studioQuery } from './api';
import { Entries } from './entries';
import { showPart, WithLibrary } from './library';
import { Tidy } from './tidy';

const PARTS: Record<string, string> = { waiting: 'memory-waiting', chats: 'memory-chats', tidy: 'memory-tidy' };

/** Everything Lumen remembers: what it saved, what waits for a yes, how it learns and uses it, and tidying up. */
export function MemoryPage({ part }: { part?: string }) {
  const { t } = useI18n();
  const mind = useQuery(mindStatusQuery);
  const settled = [useQuery(studioQuery), useQuery(learningSettingsQuery), mind].every((query) => !query.isPending);
  useEffect(() => { if (settled && part) showPart(PARTS[part]); }, [part, settled]);
  const recall = mind.data?.settings.recall;
  return <>
    <WithLibrary>{(library, retry) => <Entries library={library} kind="memory" retry={retry} title={t('memory.saved')}
      hint={recall === undefined ? t('memory.savedHint') : `${t('memory.savedHint')} ${t(recall ? 'memory.savedOn' : 'memory.savedOff')}`} />}</WithLibrary>
    <LearningReview />
    <MemoryInChats />
    <Tidy />
  </>;
}
