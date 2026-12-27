import { useMutation } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useId } from 'react';
import type { ModelPurpose } from '../../local-ai/catalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';
import { useGuardCheck, useUnload } from '../memory-api';
import { useSettingsNavigation } from '../settings-navigation';
import { useLoadedName } from './model-memory';
import { memorySize } from './model-row';

const WRITING: readonly ModelPurpose[] = ['generate', 'ask'];

/** What Lumen's own memory limit held back, and every way to go on. */
export function GuardHelp({ provider, model, busy: retrying, onRetry, onDone }: {
  provider: 'ollama' | 'lmstudio'; model: string; busy: boolean; onRetry?: (anyway?: boolean) => void; onDone: () => void;
}) {
  const { t, language, errorMessage } = useI18n();
  const hint = useId();
  const settings = useSettingsNavigation();
  const found = useGuardCheck(provider, model, true).data;
  const named = useLoadedName();
  const unload = useUnload();
  const here = useLocalSetup(provider);
  const other = useLocalSetup(found?.smaller?.provider ?? provider);
  const onError = (problem: unknown) => toast.error(errorMessage(problem));
  const shorten = useMutation({
    mutationFn: (contextLength: number) => api(`/api/local-ai/model-settings/${provider}`, { method: 'PUT', body: { model, settings: { contextLength } } }),
    onSuccess: () => { onDone(); void here.status.refetch(); }, onError,
  });
  const busy = retrying || unload.isPending || other.start.isPending || shorten.isPending;
  const smaller = found?.smaller;
  const button = 'h-8 max-w-full whitespace-normal';
  return (
    <>
      {found?.allowed ? <p>{t(found.tight ? 'hardware.tightNow' : 'hardware.roomNow')}</p>
        : found?.needBytes && found.availableBytes !== null ? <p>{t('hardware.heldBack', { need: memorySize(found.needBytes, language), limit: memorySize(found.availableBytes, language) })}</p>
          : <p>{t('error.local_guard')}</p>}
      <div className="flex flex-wrap gap-2 pt-1">
        {found?.allowed && onRetry && (
          <Button type="button" size="sm" variant="outline" className={button} disabled={busy} onClick={() => onRetry()}>{t('hardware.tryAgain')}</Button>
        )}
        {found?.loaded.map((item) => (
          <Button key={`${item.provider}/${item.model}`} type="button" size="sm" variant="outline" className={button} disabled={busy} onClick={() => unload.mutate({ provider: item.provider, model: item.model }, { onError })}>{t('hardware.unloadLabel', { name: named(item).name })}</Button>
        ))}
        {provider === 'lmstudio' && found?.shorterContext && (
          <Button type="button" size="sm" variant="outline" className={button} disabled={busy} onClick={() => shorten.mutate(found.shorterContext!)}>{t('hardware.shorter', { n: new Intl.NumberFormat(language).format(found.shorterContext) })}</Button>
        )}
        {smaller && (
          <Button type="button" size="sm" variant="outline" className={button} disabled={busy}
            onClick={() => other.start.mutate(smaller.installed ? { action: 'use', model: smaller.model, purposes: WRITING } : { action: 'pull', consent: true, setup: true, model: smaller.model, purposes: WRITING }, { onSuccess: onDone, onError })}>
            {t(smaller.installed ? 'models.useSmaller' : 'models.setUpSmaller', { name: smaller.name })}
          </Button>
        )}
        {found && !found.allowed && onRetry && (
          <Button type="button" size="sm" variant="outline" className={button} disabled={busy} aria-describedby={hint} onClick={() => onRetry(true)}>{t('models.loadAnyway')}</Button>
        )}
        <Button type="button" size="sm" variant="ghost" className={button} onClick={() => settings.open('models', 'hardware')}>{t('hardware.limitLink')}</Button>
      </div>
      {found && !found.allowed && onRetry && <p id={hint} className="text-muted-foreground">{t('models.loadAnywayHint')}</p>}
    </>
  );
}
