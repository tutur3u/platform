import { useQuery } from '@tanstack/react-query';
import { diskNeeded, freeFor, hasDiskFor, ollamaMissing } from '../../local-ai/download-check';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { filesize } from '../components/local-job-progress';
import { enginesQuery } from '../engines-api';
import { useI18n } from '../i18n';
import { machineQuery } from '../local-ai-api';

/** The version of Ollama that runs now, for the models that need a newer one. */
export const useOllamaVersion = (runtime: RuntimeId) => useQuery({ ...enginesQuery, enabled: runtime === 'ollama' }).data?.find((item) => item.id === 'ollama')?.version;

/** What stands in the way of a download on this computer, said before it starts. */
export function useObstacle(runtime: RuntimeId) {
  const { t, language } = useI18n();
  const machine = useQuery(machineQuery).data;
  const version = useOllamaVersion(runtime);
  return (id: string, sizeBytes?: number) => {
    const wanted = ollamaMissing(runtime, id, version);
    if (wanted) return { text: t('models.needsOllama', { version: wanted }), tip: t('models.needsOllamaTip', { version: wanted }) };
    const free = machine && freeFor(runtime, machine);
    if (!sizeBytes || free === undefined || hasDiskFor(sizeBytes, free)) return;
    const values = { need: filesize(diskNeeded(sizeBytes), language), free: filesize(free, language) };
    return { text: t('models.needsDisk', values), tip: t('models.needsDiskTip', values) };
  };
}
