import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect } from 'react';
import type { MindStatus } from '../../mind/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { mindStatusQuery } from '../mind-api';
import { useModelName } from '../model-choice-api';
import { useSettingsNavigation } from '../settings-navigation';

/** How long the line is in view before the model starts, so there is time to stop it. */
const SECONDS = 10;

/** Says which models the page named. `yes` is a press of the person. Without it, only seeing the line is told. */
function useTell() {
  const { errorMessage } = useI18n();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ models, yes }: { models: string; yes?: true }) => api('/api/mind/told', { method: 'POST', body: { models: JSON.parse(models) as unknown, yes } }),
    onError: (error, { yes }) => { if (yes) toast.error(errorMessage(error)); },
    onSettled: () => client.invalidateQueries({ queryKey: ['mind'] }),
  });
}
const waiting = (status?: MindStatus) => status?.settings.ai && status.settings.running ? status.ai.first : [];
const written = (models: MindStatus['ai']['first']) => JSON.stringify(models.map(({ provider, model, place, address }) => ({ provider, model, place, address })));

function useWords(models: MindStatus['ai']['first']) {
  const { t } = useI18n();
  const nameOf = useModelName(...models);
  return [...new Set(models.map((model) => t('first.model', { name: nameOf(model), provider: model.address ? `${model.label} (${model.address})` : model.label })))].join(', ');
}

/** One line before a model on another computer reads this project in the background for the first time. Nothing is sent until it was here for a while, or until the person allows a provider they did not agree to yet. */
export function FirstReadLine() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const home = useRouterState({ select: ({ location }) => location.pathname === '/home' });
  const status = useQuery(mindStatusQuery).data;
  const models = waiting(status);
  const words = useWords(models);
  const asks = status?.ai.needsYes ?? false;
  const shown = written(models);
  const covered = settings.tab !== undefined;
  const { mutate: tell, isPending: telling } = useTell();
  const stop = useMutation({
    mutationFn: () => api('/api/mind/settings', { method: 'PUT', body: { ai: false, here: true } }),
    onSuccess: () => toast.success(t('first.stopped')),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => Promise.all([['mind'], ['ai-scope']].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
  useEffect(() => {
    if (shown === '[]' || asks || covered || stop.isPending) return;
    let left = SECONDS;
    // Only time in which somebody can read it counts.
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || --left > 0) return;
      clearInterval(timer);
      tell({ models: shown });
    }, 1_000);
    return () => clearInterval(timer);
  }, [shown, asks, covered, stop.isPending, tell]);
  // Home asks for this yes itself, with everything it means beside the button.
  if (!models.length || (home && status?.ai.state === 'ask')) return null;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-1 border-t py-1 pr-20 pl-4 text-muted-foreground text-xs">
      <span className="min-w-0 wrap-anywhere">{t(asks ? 'first.asks' : 'first.reads', { models: words })}</span>
      {asks && <Button size="sm" variant="link" className="h-7 px-1 text-xs" disabled={telling || stop.isPending} onClick={() => tell({ models: shown, yes: true })}>{t('first.allow')}</Button>}
      <Button size="sm" variant="link" className="h-7 px-1 text-xs" onClick={() => settings.open('models', 'ask')}>{t('first.change')}</Button>
      <Button size="sm" variant="link" className="h-7 px-1 text-xs" disabled={stop.isPending} onClick={() => stop.mutate()}>{t('first.stop')}</Button>
    </div>
  );
}
