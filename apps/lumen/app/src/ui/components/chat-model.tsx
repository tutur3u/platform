import { useQuery } from '@tanstack/react-query';
import { Cloud, Laptop, Router } from '@tuturuuu/icons/lucide';
import { isLoopbackBaseURL, isSafeLocalModelId } from '../../local-ai/catalog';
import { same } from '../../models/alternative';
import type { Place } from '../../review/types';
import { useI18n } from '../i18n';
import { sameModel } from '../lib/local-model-list';
import { modelChoicesQuery } from '../model-choice-api';
import type { ProviderInfo } from '../types';
import { ModelHere } from './model-here';
import { localStatusQuery } from './model-picker';

export interface ChatModelProps {
  id: string;
  provider?: ProviderInfo;
  model: string;
  disabled: boolean;
  onChoose: (provider: string, model: string) => void;
}

/** Where the model runs that answers next, as soon as that is known. */
export function useModelPlace(provider: ProviderInfo | undefined, model: string) {
  // A local server can also be another computer on the network. The list says so, and until it is here the server's address does.
  const list = useQuery({ ...modelChoicesQuery, enabled: Boolean(provider?.local) }).data;
  const address = useQuery({ ...localStatusQuery(provider?.id ?? ''), enabled: false }).data?.baseURL;
  const at = provider && model ? { provider: provider.id, label: provider.label, model } : undefined;
  const listed = [...(list?.models ?? []), ...Object.values(list?.usual ?? {}).flatMap((item) => item ?? [])];
  const known = at && provider?.local ? listed.find((item) => same(item, at)) ?? listed.find((item) => item.provider === at.provider && sameModel(model, item.model)) : undefined;
  const here = address === undefined ? undefined : !isSafeLocalModelId(model) ? 'cloud' : isLoopbackBaseURL(address) ? 'device' : 'network';
  const place: Place | undefined = provider?.local ? known?.place ?? here : 'cloud';
  return { at, known, place };
}

/** Who answers next and where that model runs, and another one for this chat or for every question. */
export function ChatModel({ id, provider, model, disabled, onChoose }: ChatModelProps) {
  const { at, known, place } = useModelPlace(provider, model);
  return <div className="chat-model"><ModelHere job="ask" id={id} value={at && place ? { ...at, model: known?.model ?? model, place } : null} waiting={at?.model} disabled={disabled} onChange={(next) => onChoose(next.provider, next.model)} /></div>;
}

/** Where questions go. A local server can also be another computer on the network, so its address decides. */
export function ModelPlace({ provider }: { provider: ProviderInfo }) {
  const { t } = useI18n();
  // The page asks for this; here it is only read.
  const { baseURL: address, linked } = useQuery({ ...localStatusQuery(provider.id), enabled: false }).data ?? {};
  if (provider.local && !address) return null;
  const [Icon, label, hint] = !provider.local ? [Cloud, t('models.cloudWord'), t('models.cloudState', { name: provider.label })]
    : linked ? [Router, t('here.place.linked'), t('models.linkedState')]
    : isLoopbackBaseURL(address!) ? [Laptop, t('models.local'), t('models.hereState')]
      : [Router, t('conversation.network'), t('conversation.networkHint', { name: provider.label })];
  return <span className="chat-place" title={hint}><Icon aria-hidden="true" /><span>{label}</span></span>;
}
