import { ProviderMark } from './provider-mark';
import { useForm } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId } from 'react';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';
import { type SettingsInfo, settingsQuery, useSaveSettings } from '../settings-api';
import { ModelPicker } from './model-picker';
import { SettingsRow, SettingsSection } from './settings-section';

const ANY = '__any__';

/** Which source and model Generate and Ask start with. */
export function DefaultsSection() {
  const { t } = useI18n();
  const settings = useQuery(settingsQuery);
  if (!settings.data) return null;
  return (
    <SettingsSection id="defaults" title={t('settings.defaults')}>
      <DefaultsForm settings={settings.data} />
    </SettingsSection>
  );
}

function DefaultsForm({ settings }: { settings: SettingsInfo }) {
  const { t, errorMessage } = useI18n();
  const meta = useQuery(metaQuery);
  const save = useSaveSettings();
  const ids = useId();
  const values = settings.values;
  const form = useForm({
    defaultValues: {
      generateProvider: values['default.generate.provider'] ?? '',
      generateModel: values['default.generate.model'] ?? '',
      askProvider: values['default.ask.provider'] ?? '',
      askModel: values['default.ask.model'] ?? '',
    },
    onSubmit: async ({ value, formApi }) => {
      try {
        await save.mutateAsync({
          'default.generate.provider': value.generateProvider || null,
          'default.generate.model': value.generateModel.trim() || null,
          'default.ask.provider': value.askProvider || null,
          'default.ask.model': value.askModel.trim() || null,
        });
        formApi.reset(value);
        toast.success(t('settings.saved'));
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
  });
  const providers = meta.data?.providers ?? [];

  const row = (task: 'generate' | 'ask') => {
    const providerName = task === 'generate' ? 'generateProvider' : 'askProvider';
    const modelName = task === 'generate' ? 'generateModel' : 'askModel';
    return (
      <div className="default-model-row" role="group" aria-label={t(task === 'generate' ? 'settings.defaultGenerate' : 'settings.defaultAsk')}>
        <span className="font-medium text-sm">{t(task === 'generate' ? 'settings.defaultGenerate' : 'settings.defaultAsk')}</span>
        <form.Field name={providerName}>
          {(field) => (
            <Select disabled={save.isPending} value={field.state.value || ANY} onValueChange={(next) => {
              const id = next === ANY ? '' : next;
              if (id === field.state.value) return;
              field.handleChange(id);
              form.setFieldValue(modelName, providers.find((item) => item.id === id)?.defaultModel ?? '');
            }}>
              <SelectTrigger className="w-full min-w-0" aria-label={[t(task === 'generate' ? 'settings.defaultGenerate' : 'settings.defaultAsk'), t('generate.provider')].join(' · ')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t('settings.lastUsed')}</SelectItem>
                {providers
                  .filter((provider) => task === 'generate' || provider.canAnswer)
                  .map((provider) => (
                    <SelectItem key={provider.id} value={provider.id}>
                      <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={provider.id} /><span className="truncate">{provider.label}</span></span>
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values[providerName]}>
          {(providerId) => {
            const provider = providers.find((item) => item.id === providerId);
            return (
              <form.Field name={modelName}>
                {(field) =>
                  provider ? (
                    <div className="min-w-0">
                      <ModelPicker compact key={provider.id} id={`${ids}-${task}`} provider={provider} value={field.state.value} onChange={field.handleChange} />
                    </div>
                  ) : null
                }
              </form.Field>
            );
          }}
        </form.Subscribe>
      </div>
    );
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      {row('generate')}
      {row('ask')}
      <form.Subscribe selector={(state) => [state.isDirty, state.isSubmitting] as const}>
        {([dirty, submitting]) => dirty && (
          <div className="flex justify-end gap-2 border-t p-2">
            <Button type="button" size="sm" variant="ghost" disabled={submitting} onClick={() => form.reset()}>{t('app.cancel')}</Button>
            <Button type="submit" size="sm" disabled={submitting}>{t('app.save')}</Button>
          </div>
        )}
      </form.Subscribe>
    </form>
  );
}

/** Log detail and telemetry. */
export function PrivacySection() {
  const { t, errorMessage } = useI18n();
  const settings = useQuery(settingsQuery);
  const save = useSaveSettings();
  const values = settings.data?.values;
  const update = async (change: Parameters<typeof save.mutateAsync>[0]) => {
    try {
      await save.mutateAsync(change);
      toast.success(t('settings.saved'));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  if (!values) return null;
  return (
    <SettingsSection id="privacy" title={t('settings.privacy')}>
      <SettingsRow label={t('settings.verbose')} hint={t('settings.verboseHint')}>
        <Switch
          aria-label={t('settings.verbose')}
          checked={values['logs.verbose'] === true}
          onCheckedChange={(checked) => void update({ 'logs.verbose': checked })}
        />
      </SettingsRow>
      <SettingsRow label={t('settings.telemetry')} hint={t('settings.telemetryHint')}>
        <Switch aria-label={t('settings.telemetry')} checked={false} disabled />
      </SettingsRow>
    </SettingsSection>
  );
}
