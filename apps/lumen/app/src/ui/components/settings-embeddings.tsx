import { standalone } from '../../standalone';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { useId } from 'react';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';
import { embeddingsQuery, settingsQuery, useSaveSettings } from '../settings-api';
import { BuiltinModelSetup } from './builtin-model-setup';
import { ModelPicker } from './model-picker';
import { SettingsSection } from './settings-section';

const OFF = 'off';

/**
 * Embeddings from a model on this computer find records close in meaning, for related
 * records and for choosing what Ask reads. Nothing leaves the computer.
 */
export function EmbeddingsSection() {
  const { t, errorMessage } = useI18n();
  const ids = useId();
  const client = useQueryClient();
  const meta = useQuery(metaQuery);
  const settings = useQuery(settingsQuery);
  const status = useQuery(embeddingsQuery);
  const save = useSaveSettings();
  const values = settings.data?.values;
  const providerId = values?.['embeddings.provider'] ?? OFF;
  const model = values?.['embeddings.model'] ?? '';
  const provider = meta.data?.providers.find((item) => item.local && item.id === providerId);
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['embeddings'] });
    void client.invalidateQueries({ queryKey: ['related'] });
  };

  const store = async (next: { 'embeddings.provider'?: 'off' | 'builtin' | 'ollama' | 'lmstudio'; 'embeddings.model'?: string }) => {
    try {
      await save.mutateAsync(next);
      refresh();
      toast.success(t('settings.saved'));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const index = useMutation({
    mutationFn: () => api<{ indexed: number; skipped: number; total: number }>('/api/embeddings/index', { method: 'POST', body: {} }),
    onMutate: () => toast.loading(t('embeddings.indexing'), { id: 'embeddings' }),
    onSuccess: (result) => {
      toast.success(t('embeddings.indexed', { n: result.indexed }), {
        id: 'embeddings',
        description: result.indexed + result.skipped < result.total ? t('embeddings.more') : undefined,
      });
      refresh();
    },
    onError: (error) => toast.error(errorMessage(error), { id: 'embeddings' }),
  });

  const data = status.data;
  const indexing = index.isPending || data?.state === 'indexing';
  const done = data && data.total ? Math.round((data.indexed / data.total) * 100) : 0;

  return (
    <SettingsSection id="guide-embeddings" title={t('embeddings.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <label htmlFor={ids} className="font-medium text-sm">{t('embeddings.source')}</label>
        <Select
          value={providerId}
          onValueChange={(next) => void store({ 'embeddings.provider': next as 'off' | 'builtin' | 'ollama' | 'lmstudio' })}
        >
          <SelectTrigger id={ids} className="w-full sm:w-80 embedding-source" aria-label={t('embeddings.source')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={OFF}>{t('embeddings.off')}</SelectItem>
            {!standalone && <SelectItem value="builtin">{t('local.builtinGemma')}</SelectItem>}
            {(meta.data?.providers ?? [])
              .filter((item) => item.local)
              .map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      {!standalone && <BuiltinModelSetup selected={providerId === 'builtin'} />}
      {provider && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <label htmlFor={`${ids}-model`} className="font-medium text-sm">{t('embeddings.model')}</label>
          <div className="w-full min-w-0 sm:w-80">
            <ModelPicker id={`${ids}-model`} provider={provider} value={model} onChange={(next) => void store({ 'embeddings.model': next })} />
          </div>
        </div>
      )}
      {(provider || providerId === 'builtin') && data && (
        <div className="space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium">{t('embeddings.status')}</span>
              <span className={data.state === 'unavailable' ? 'text-destructive' : 'text-muted-foreground'} role="status">
                {data.state === 'unavailable'
                  ? data.error
                    ? errorMessage(new ApiError(data.error))
                    : t('embeddings.unavailable')
                  : t('embeddings.count', { n: data.indexed, total: data.total })}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!model || data.error === 'embeddings_download_required' || indexing}
              onClick={() => index.mutate()}
            >
              <RefreshCw className={indexing ? 'size-4 motion-safe:animate-spin' : 'size-4'} aria-hidden="true" />
              {t(indexing ? 'embeddings.indexing' : 'embeddings.indexNow')}
            </Button>
          </div>
          <Progress value={done} aria-label={t('embeddings.status')} aria-valuetext={t('embeddings.count', { n: data.indexed, total: data.total })} />
        </div>
      )}
    </SettingsSection>
  );
}
