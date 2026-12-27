import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useState } from 'react';
import type { LocalJob } from '../../local-ai/jobs';
import { isLoopbackBaseURL, type ModelPurpose } from '../../local-ai/catalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { localJobsQuery, localProvidersQuery, type SetupStatus } from '../local-ai-api';
import { type SettingValues, useSaveSettings } from '../settings-api';
import { useSmallerModel } from './model-advice';
import { type RowModel, useMemoryFit } from './model-row';

export const JOB_NAMES = { generate: 'settings.defaultGenerate', ask: 'settings.defaultAsk', embeddings: 'models.findRelated' } as const;

interface Choice { provider: string; model: string | null; jobs: readonly ModelPurpose[] }
interface Asked { choice: Choice; model: RowModel & { title: string }; done?: () => void }

/**
 * Puts one model to work. On this computer it is loaded first and saved only when that works, so the
 * model used before stays. The server also checks that it can do the job. A model that likely does not
 * fit in memory is asked about first, never refused.
 */
export function useAssignModel(): { save: (choice: Choice, model?: Asked['model'], done?: () => void) => void; pending: boolean; warning: ReactNode } {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const saveSettings = useSaveSettings();
  const fitOf = useMemoryFit();
  const [asked, setAsked] = useState<Asked>();
  const isHere = (id: string) => client.getQueryData(localProvidersQuery.queryKey)?.some((item) => item.id === id && item.state === 'running' && isLoopbackBaseURL(item.baseURL)) ?? false;
  const assign = useMutation({
    mutationFn: async ({ provider, model, jobs, anyway }: Choice & { anyway?: boolean }) => {
      if (model && isHere(provider)) {
        const job = await api<LocalJob>(`/api/local-ai/runtime/${provider}`, { method: 'POST', body: { action: 'use', model, purposes: jobs, anyway } });
        client.setQueryData<SetupStatus>(['local-setup', provider], (before) => ({ ...before, job }));
        return false;
      }
      await saveSettings.mutateAsync(Object.fromEntries(jobs.flatMap((job) => {
        const prefix = job === 'embeddings' ? job : `default.${job}`;
        return [[`${prefix}.provider`, provider || null], [`${prefix}.model`, model]];
      })) as SettingValues);
      return true;
    },
    onSuccess: (saved, { jobs, provider }) => {
      if (!saved) {
        for (const queryKey of [['local-setup', provider], localJobsQuery.queryKey]) void client.invalidateQueries({ queryKey });
        return;
      }
      if (jobs.includes('embeddings')) for (const key of ['embeddings', 'related']) void client.invalidateQueries({ queryKey: [key] });
      toast.success(t('settings.saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const run = (choice: Choice & { anyway?: boolean }, done?: () => void) => assign.mutate(choice, { onSuccess: done });
  return {
    pending: assign.isPending,
    save: (choice, model, done) => {
      const fit = model && !model.loaded ? fitOf(model, isHere(choice.provider)) : undefined;
      if (model && fit && (fit.fit === 'close' || fit.fit === 'tooBig')) setAsked({ choice, model, done });
      else run(choice, done);
    },
    warning: asked && <MemoryWarning model={asked.model} onClose={() => setAsked(undefined)} onUse={() => run({ ...asked.choice, anyway: true }, asked.done)} />,
  };
}

function MemoryWarning({ model, onClose, onUse }: { model: Asked['model']; onClose: () => void; onUse: () => void }) {
  const { t } = useI18n();
  const fit = useMemoryFit()(model, true);
  const smaller = useSmallerModel(model);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(fit?.fit === 'tooBig' ? 'models.warnBig' : 'models.warnNow', { name: model.title })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{fit?.why}</p>
              {smaller && <p>{t(smaller.installed ? 'models.smallerInstalled' : 'models.smallerDownload', { name: smaller.title })}</p>}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onUse}>{t('models.useAnyway')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
