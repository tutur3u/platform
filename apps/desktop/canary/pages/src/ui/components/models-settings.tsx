import { useQuery } from '@tanstack/react-query';
import { useI18n } from '../i18n';
import { modelSource, modelTool } from '../lib/model-sources';
import { localProvidersQuery } from '../local-ai-api';
import { settingsQuery } from '../settings-api';
import { MainQuestion, ScopeSection } from './ai-scope';
import { BetterModel } from './model-advice';
import { ModelActivity } from './model-job';
import { EnginesPage } from './model-engines';
import { HardwarePage } from './model-hardware';
import { ModelJobs } from './model-jobs';
import { ModelList } from './model-list';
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
      <MainQuestion />
      <ScopeSection />
      <ModelJobs choose={choose} />
      {status.error && <p role="alert" className="text-destructive text-sm">{errorMessage(status.error)}</p>}
      <BetterModel providers={providers} />
      <ModelActivity providers={providers} />
      <ModelSources providers={providers} keys={keys} />
      <ModelTools />
      {status.data && <ModelList providers={providers} values={values} />}
    </>
  );
}
