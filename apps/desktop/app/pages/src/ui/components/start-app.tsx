import { Play } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef } from 'react';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';

/** Starts the app that runs a model, right where a message says it is not running. */
export function StartApp({ id, name, onStarted }: { id: 'ollama' | 'lmstudio'; name: string; onStarted: () => void }) {
  const { t, errorMessage } = useI18n();
  const { status, start } = useLocalSetup(id);
  const job = status.data?.job;
  const working = start.isPending || job?.state === 'working';
  const asked = useRef(false);
  useEffect(() => {
    if (!asked.current || job?.state !== 'done') return;
    asked.current = false;
    onStarted();
  }, [job, onStarted]);
  if (!status.data?.installed) return null;
  const error = start.error ?? (job?.state === 'failed' ? new ApiError(job.error) : undefined);
  return (
    <>
      <Button type="button" size="sm" variant="outline" className="h-7" aria-label={`${t('models.start')} · ${name}`} disabled={working}
        onClick={() => { asked.current = true; start.mutate({ action: 'start' }); }}>
        <Play aria-hidden="true" />{t('models.start')}
      </Button>
      {error && !working && <span role="alert" className="text-destructive text-xs">{errorMessage(error)}</span>}
    </>
  );
}
