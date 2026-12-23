import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from '@tuturuuu/icons/lucide';
import { useI18n } from '../i18n';
import { modelSource, modelTool } from '../lib/model-sources';
import { localProvidersQuery } from '../local-ai-api';
import { settingsQuery } from '../settings-api';
import { BetterModel } from './model-advice';
import { ModelActivity } from './model-job';
import { ModelPicks } from './model-add';
import { EnginesPage } from './model-engines';
import { HardwarePage } from './model-hardware';
import { ModelJobs } from './model-jobs';
import { ModelSourcePage } from './model-source-page';
import { ModelSources, ModelTools } from './model-sources';
import './models.css';

/** Which model does each job, where models come from and what suits this computer. Each source has its own page. */
export function ModelsSettings({ part, keys }: { part?: string; keys: boolean }) {
  const source = modelSource(part);
  const tool = modelTool(part);
  if (tool) return tool.part === 'engines' ? <EnginesPage /> : <HardwarePage />;
  return source ? <ModelSourcePage key={source.id} source={source} keys={keys} /> : <Overview keys={keys} choose={part} />;
}

function Overview({ keys, choose }: { keys: boolean; choose?: string }) {
  const { t, errorMessage } = useI18n();
  const status = useQuery(localProvidersQuery);
  const values = useQuery(settingsQuery).data?.values;
  const providers = status.data ?? [];
  return (
    <>
      <ModelJobs choose={choose} />
      {status.error && <p role="alert" className="text-destructive text-sm">{errorMessage(status.error)}</p>}
      <BetterModel providers={providers} />
      <ModelActivity providers={providers} />
      <ModelSources providers={providers} keys={keys} />
      <ModelTools />
      {status.data && <ModelPicks providers={providers} values={values} />}
      <Link to="/benchmark" className="flex w-fit items-center gap-1 rounded-md text-muted-foreground text-sm underline-offset-4 hover:text-foreground hover:underline">
        {t('bench.link')}<ChevronRight aria-hidden="true" className="size-4 shrink-0" />
      </Link>
    </>
  );
}
