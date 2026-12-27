import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TOOLS } from '../../../studio/types';
import { useI18n } from '../../i18n';
import { SettingsSection } from '../settings-section';
import { studioQuery } from './api';
import { Builtins } from './builtins';
import { Entries } from './entries';
import { showPart, WithLibrary } from './library';
import { LocalTool } from './local-tool';

/** Instructions to reuse in chats, the person's own and those that come with the app, and small checks that run on this computer. */
export function SkillsPage({ part }: { part?: string }) {
  const { t } = useI18n();
  const settled = !useQuery(studioQuery).isPending;
  useEffect(() => { if (settled && part === 'plugins') showPart('plugins'); }, [part, settled]);
  return <WithLibrary>{(library, retry) => <>
    <Entries library={library} kind="skill" retry={retry} title={t('skill.yours')} hint={t('studio.skillHint')} />
    <Builtins library={library} retry={retry} />
    <SettingsSection id="plugins" title={t('studio.plugins')} description={t('studio.local')}>
      {TOOLS.map((tool) => <LocalTool key={tool} library={library} tool={tool} />)}
    </SettingsSection>
  </>}</WithLibrary>;
}
