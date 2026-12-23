import { useI18n } from '../i18n';
import { modelTitle } from '../lib/local-model-list';
import { isRuntime } from './load-anyway';
import { ProviderMark } from './provider-mark';

/** Who is speaking on the left side: the provider's mark and the model that answered. */
export function ChatIdentity({ provider, model }: { provider: string; model?: string }) {
  const { t } = useI18n();
  return (
    <>
      <span className="chat-avatar" aria-hidden="true"><ProviderMark provider={provider} size={16} /></span>
      <p className="chat-name" title={model}>{!model ? t('chat.assistant') : isRuntime(provider) ? modelTitle(model, undefined, provider) : model}</p>
    </>
  );
}
