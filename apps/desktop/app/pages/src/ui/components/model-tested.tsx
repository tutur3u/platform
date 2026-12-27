import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import type { TestedModel } from '../../local-ai/tested-model';
import { api } from '../api';
import { useI18n } from '../i18n';
import { localProvidersQuery, useLocalSetup } from '../local-ai-api';
import { Fact } from './icon-fact';

/** Where an installed model differs from the one Lumen tested: another build, or a shorter context now. */
export function TestedFacts({ tested }: { tested: TestedModel }) {
  const { t, language } = useI18n();
  const { sameVersion, version, shortContext, context } = tested;
  const number = new Intl.NumberFormat(language);
  return <>
    {sameVersion === false && <Fact icon={FlaskConical} text={t('models.notTested')} tip={t('models.tested.otherVersion', { version: version ?? '' })} />}
    {sameVersion === null && <Fact icon={FlaskConical} text={t('models.tested.versionWord')} tip={t('models.tested.unknownVersion')} />}
    {shortContext && <Fact icon={TriangleAlert} tone="warning" text={t('hardware.longContext', { n: new Intl.NumberFormat(language, { notation: 'compact' }).format(shortContext) })}
      tip={t('models.tested.shortContext', { now: number.format(shortContext), tested: number.format(context) })} />}
  </>;
}

/** For a model that keeps a person's own settings: the way to the tested ones. This saves them, and loads the model again when needed. */
export function TestedSettings({ provider, model, tested, busy }: { provider: RuntimeId; model: string; tested: TestedModel; busy: boolean }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const { status } = useLocalSetup(provider);
  const use = useMutation({
    mutationFn: () => api(`/api/local-ai/model-settings/${provider}`, { method: 'PUT', body: { model, settings: { contextLength: tested.context, reasoning: tested.reasoning } } }),
    onSuccess: () => { void status.refetch(); void client.invalidateQueries({ queryKey: localProvidersQuery.queryKey }); },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (tested.settings !== 'own') return null;
  return (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">{t('models.tested.ownSettings')}</p>
      <Button type="button" size="sm" variant="outline" disabled={busy || use.isPending} onClick={() => use.mutate()}>{t('models.tested.use')}</Button>
    </div>
  );
}
