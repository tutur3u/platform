import { useQuery } from '@tanstack/react-query';
import { LINKED_BY_DEFAULT } from '../../chat/scope-links';
import type { ChatThread } from '../../chat/types';
import { useModelPlace } from '../components/chat-model';
import { useRuns } from '../components/model-runs';
import { useI18n } from '../i18n';
import { mindStatusQuery } from '../mind-api';
import type { ProviderInfo } from '../types';

/** Who answers next. Without it nothing is said about where records go. */
export interface Answers { provider?: ProviderInfo; model: string }

/** What a chat that is limited to datasets says about its records and, once they are included, about linked ones in other datasets and My profile. */
export function useLinkedText({ scope, linked }: Pick<ChatThread, 'scope' | 'linked'>, { provider, model }: Answers) {
  const { t } = useI18n();
  const profile = useQuery(mindStatusQuery).data?.profileGoesAlong;
  const { place } = useModelPlace(provider, model);
  const answers = provider && place ? { provider: provider.id, place } : undefined;
  const runs = useRuns(answers);
  // Another computer in the network, or one linked with LM Studio, gets them too.
  const sent = provider && answers && runs(answers) !== 'device' ? ` ${t('ask.scopeSent', { provider: provider.label })}` : '';
  const limited = scope.kind === 'collections';
  const included = limited && linked === true;
  return {
    /** The whole sentence, for the datasets with these names. */
    whole: (names: string) => included ? t(profile ? 'ask.scopeAllProfile' : 'ask.scopeAll', { name: names }) + sent : limited ? t('ask.scopeOnly', { name: names }) : '',
    /** Beside their names, where there is little room. Only when linked records go along. */
    short: included ? t(`ask.linked${sent ? 'Sent' : 'Used'}${profile ? 'Profile' : ''}`) : '',
    /** Before a dataset is chosen. */
    before: LINKED_BY_DEFAULT ? t('ask.scopeBefore') + sent : t('ask.scopeBeforeOnly'),
  };
}
