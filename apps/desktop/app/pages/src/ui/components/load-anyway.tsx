import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef } from 'react';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';

export const isRuntime = (id: string | undefined): id is RuntimeId => id === 'ollama' || id === 'lmstudio';

/** Loads a model once although the memory check refused it, then goes on with what was asked. The limit stays as it is. */
export function LoadAnyway({ provider, model, disabled, onLoaded }: { provider: RuntimeId; model: string; disabled?: boolean; onLoaded: () => void }) {
  const { t, errorMessage } = useI18n();
  const { status, start } = useLocalSetup(provider);
  const asked = useRef(false);
  const job = status.data?.job;
  const working = start.isPending || job?.state === 'working';
  useEffect(() => {
    if (!asked.current || start.isPending || !job || job.state === 'working') return;
    asked.current = false;
    if (job.state === 'done') onLoaded();
  }, [job, start.isPending, onLoaded]);
  const problem = start.error ?? (job?.state === 'failed' && job.model === model ? new ApiError(job.error) : undefined);
  return (
    <div className="mt-2 space-y-1">
      <Button type="button" size="sm" variant="outline" disabled={disabled || working}
        onClick={() => start.mutate({ action: 'load', model, purposes: ['ask'], anyway: true }, { onSuccess: () => { asked.current = true; } })}>
        {t(working ? 'models.loadingAnyway' : 'models.loadAnyway')}
      </Button>
      <p className="text-muted-foreground text-xs">{t('models.loadAnywayHint')}</p>
      {problem && <p role="alert" className="text-destructive text-xs">{errorMessage(problem)}</p>}
    </div>
  );
}
