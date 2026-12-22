import { Loading } from './loading';
import { useForm } from '@tanstack/react-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { api } from '../api';
import { useI18n } from '../i18n';
import type { LocalProviderStatus } from '../types';
import { LocalModelSetup } from './local-model-setup';
import { SettingsSection } from './settings-section';

const localProvidersQuery = {
  queryKey: ['local-providers'],
  queryFn: () => api<LocalProviderStatus[]>('/api/local-providers'),
  refetchOnMount: 'always' as const,
};

/** Ollama and LM Studio: their address, whether they answer, and how many models they have. */
export function LocalProvidersSection() {
  const { t } = useI18n();
  const status = useQuery(localProvidersQuery);
  return (
    <SettingsSection id="local" title={t('local.title')}>
      {(status.data ?? []).map((provider) => (
        <LocalProviderRow key={provider.id} provider={provider} refreshing={status.isFetching} onRefresh={() => void status.refetch()} />
      ))}
      {status.isPending && <Loading className="p-4" />}
    </SettingsSection>
  );
}

function LocalProviderRow({ provider, refreshing, onRefresh }: { provider: LocalProviderStatus; refreshing: boolean; onRefresh: () => void }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const form = useForm({
    defaultValues: { baseURL: provider.baseURL },
    onSubmit: async ({ value }) => {
      try {
        const updated = await api<LocalProviderStatus>(`/api/local-providers/${provider.id}`, { method: 'PUT', body: { baseURL: value.baseURL.trim() } });
        await Promise.all([
          client.invalidateQueries({ queryKey: ['local-providers'] }),
          client.invalidateQueries({ queryKey: ['local-provider', provider.id] }),
          client.invalidateQueries({ queryKey: ['meta'] }),
        ]);
        form.reset({ baseURL: updated.baseURL });
        const saved = updated.models.length === 1 ? 'local.savedRunningOne' : 'local.savedRunning';
        toast.success(updated.state === 'running'
          ? t(saved, { name: provider.label, n: updated.models.length })
          : t('local.saved', { name: provider.label }));
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
  });

  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" role="status">
          <span className="font-medium text-sm">{provider.label}</span>
          {provider.state === 'running' ? (
            <Badge variant="success">
              {provider.models.length === 0
                ? t('local.runningEmpty')
                : t(provider.models.length === 1 ? 'local.runningOne' : 'local.running', { n: provider.models.length })}
            </Badge>
          ) : provider.state === 'error' ? (
            <Badge variant="error">{t('local.notAnswering')}</Badge>
          ) : (
            <Badge variant="outline">{t('local.notRunning')}</Badge>
          )}
        </div>
        <Button variant="ghost" size="sm" onClick={() => {
          onRefresh();
          void client.invalidateQueries({ queryKey: ['local-setup', provider.id] });
        }} disabled={refreshing}>
          <RefreshCw className={refreshing ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />
          {t('local.check')}
        </Button>
      </div>
      {provider.state === 'error' && (
        <p role="alert" className="text-destructive text-xs">
          {t('local.healthErrorHint', { name: provider.label, url: provider.baseURL })}
        </p>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="baseURL">
          {(field) => (
            <Input
              value={field.state.value}
              spellCheck={false}
              aria-label={t('local.addressLabel', { name: provider.label })}
              placeholder={provider.defaultBaseURL}
              className="min-w-0 grow basis-52 font-mono text-xs"
              onChange={(event) => field.handleChange(event.target.value)}
            />
          )}
        </form.Field>
        <form.Subscribe selector={(state) => [state.isDirty, state.isSubmitting] as const}>
          {([dirty, submitting]) => (
            <Button type="submit" className="ml-auto" variant="outline" disabled={!dirty || submitting}>
              {t('app.save')}
            </Button>
          )}
        </form.Subscribe>
      </form>
      <LocalModelSetup provider={provider} />
    </div>
  );
}
