import { useQuery } from '@tanstack/react-query';
import { linksGoAlong } from '../../chat/scope-links';
import type { ChatScope } from '../../chat/types';
import { useModelPlace } from '../components/chat-model';
import { useI18n } from '../i18n';
import { mindStatusQuery } from '../mind-api';
import type { ProviderInfo } from '../types';

/** Who answers next. Without it nothing is said about where records go. */
export interface Answers { provider?: ProviderInfo; model: string }

/** What a chat that is limited to datasets says about what else goes along: linked records, which can be in other datasets, and My profile. */
export function useLinkedText(scope: ChatScope, { provider, model }: Answers) {
  const { t } = useI18n();
  const profile = useQuery(mindStatusQuery).data?.profileGoesAlong;
  const { place } = useModelPlace(provider, model);
  // Another computer in the network gets them too.
  const sent = provider && place && place !== 'device' ? ` ${t('ask.scopeSent', { provider: provider.label })}` : '';
  const limited = scope.kind === 'collections' && linksGoAlong(scope);
  return {
    /** The whole sentence, for the datasets with these names. */
    whole: (names: string) => limited ? t(profile ? 'ask.scopeAllProfile' : 'ask.scopeAll', { name: names }) + sent : '',
    /** Beside their names, where there is little room. */
    short: limited ? t(`ask.linked${sent ? 'Sent' : 'Used'}${profile ? 'Profile' : ''}`) : '',
    /** Before a dataset is chosen. */
    before: linksGoAlong({ kind: 'collections', ids: [] }) ? t('ask.scopeBefore') + sent : '',
  };
}
