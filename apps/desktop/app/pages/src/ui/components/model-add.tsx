import { ClipboardCheck, Download, FlaskConical, Search, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { filterDiscoverableModels, findInstalledModel, isLeftOut, isSafePullModelName, type ModelPurpose } from '../../local-ai/catalog';
import { ollamaFrom } from '../../local-ai/download-check';
import { kindFromName } from '../../local-ai/model-facts';
import { findPick, type ModelPick } from '../../local-ai/recommendations';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { useI18n } from '../i18n';
import { type LocalProvider, readableModel } from '../lib/local-model-list';
import { useObstacle } from '../lib/model-obstacle';
import { useLocalSetup } from '../local-ai-api';
import { Fact } from './icon-fact';
import { filesize } from './local-job-progress';
import { JobModelRow, useBusyWith, WaitButton } from './model-job';
import { ModelDetails } from './model-details';
import { ModelFacts, useMemoryFit } from './model-row';
import { SettingsSection } from './settings-section';

/** Starts a download or puts an installed model to work, and says so when that is refused. */
function useStart(provider: LocalProvider) {
  const { errorMessage } = useI18n();
  const setup = useLocalSetup(provider.id);
  return {
    waitsFor: useBusyWith(provider.id),
    start: (body: Record<string, unknown>) => setup.start.mutate(body, { onError: (error) => toast.error(errorMessage(error)) }),
  };
}

/** How a model did in Lumen's own test, or that it has not been tested. */
function TestFacts({ test, runtime }: { test: ModelPick['test']; runtime: RuntimeId }) {
  const { t } = useI18n();
  if (!test) return <Fact icon={FlaskConical} text={t('models.notTested')} tip={t('models.untested')} />;
  const [n, total] = test.answers;
  return <>
    <Fact icon={ClipboardCheck} part={n / total} text={`${n}/${total}`} tip={t('models.score', { n, total })} />
    {runtime !== 'lmstudio' && <Fact icon={FlaskConical} text={t('models.notTestedIn', { name: 'Ollama' })} tip={t('models.otherBuild')} />}
  </>;
}

/** Finds a model to download by name. The short list shows first; any full name can be typed. */
export function FindModel({ provider }: { provider: LocalProvider }) {
  const { t, language } = useI18n();
  const { waitsFor, start } = useStart(provider);
  const fitOf = useMemoryFit();
  const obstacleOf = useObstacle(provider.id);
  const [query, setQuery] = useState('');
  const typed = query.trim();
  const found = filterDiscoverableModels(provider.id, { query: typed }).filter((item) => typed || !findInstalledModel(provider.id, provider.models, item.id));
  // Those too big for this computer come last. The rest keep their order: tested ones first, then from small to large.
  const rows = found.map((item) => {
    const pick = findPick(provider.id, item.id);
    const model = { id: item.id, sizeBytes: item.sizeBytes, context: pick?.context, kind: item.tier === 'embeddings' ? 'embedding' as const : 'chat' as const };
    return { item, pick, model, tooBig: fitOf(model, true)?.fit === 'tooBig', obstacle: findInstalledModel(provider.id, provider.models, item.id) ? undefined : obstacleOf(item.id, item.sizeBytes) };
  }).sort((a, b) => Number(a.tooBig) - Number(b.tooBig));
  // A full name that is not in the short list can still be downloaded.
  const other = typed && isSafePullModelName(provider.id, typed) && /[:/]|\d/.test(typed) && !found.some((item) => item.id === typed) && !findInstalledModel(provider.id, provider.models, typed) ? typed : '';
  const otherObstacle = other && ollamaFrom(other) ? obstacleOf(other) : undefined;
  const button = (id: string, name: string, purpose: ModelPurpose) => findInstalledModel(provider.id, provider.models, id)
    ? <Badge variant="secondary">{t('local.installed')}</Badge>
    : (
      <WaitButton size="sm" variant="outline" className="h-8" waitsFor={waitsFor} aria-label={`${t('local.downloadAction')} ${name}`}
        onClick={() => start({ action: 'pull', consent: true, model: id, purpose, use: false })}>
        <Download aria-hidden="true" />{t('local.downloadAction')}
      </WaitButton>
    );
  return (
    <SettingsSection id="downloads" title={t('models.download')}>
      <div className="relative p-2">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('models.addSearch')} spellCheck={false} maxLength={200} className="h-9 pl-9"
          placeholder={t('models.addSearchHint', { name: provider.id === 'ollama' ? 'qwen3.5:4b' : 'qwen/qwen3.5-4b' })} />
      </div>
      {(found.length > 0 || other) && (
        <ul className="model-rows">
          {rows.map(({ item, pick, model, obstacle }) => {
            return (
              <JobModelRow key={item.id} provider={provider.id} ids={[item.id]} installed={false} purpose={item.purposes[0]} title={item.name} manyFacts facts={(
                <ModelFacts name={item.name} model={model}>{model.kind === 'chat' && <TestFacts test={pick?.test} runtime={provider.id} />}{obstacle && <Fact icon={TriangleAlert} tone="warning" {...obstacle} />}</ModelFacts>
              )} actions={(working) => <>
                {!working && !obstacle && button(item.id, item.name, item.purposes[0]!)}
                <ModelDetails title={item.name} id={item.id} facts={[
                  [t('models.for'), model.kind === 'embedding' ? t('models.canRelated') : `${t('models.canGenerate')} ${t('models.canAsk')}`],
                  [t('models.size'), t('models.sizeTip', { size: filesize(item.sizeBytes, language) })],
                  [t('models.memory'), fitOf(model, true)?.why],
                ]} />
              </>} />
            );
          })}
          {other && <JobModelRow provider={provider.id} ids={[other]} installed={false} purpose={kindFromName(other) === 'embedding' ? 'embeddings' : 'ask'} title={readableModel(other)} facts={<span className="text-muted-foreground text-xs">{otherObstacle?.tip ?? t('models.unknownModel')}</span>} actions={(working) => !working && !otherObstacle && button(other, other, kindFromName(other) === 'embedding' ? 'embeddings' : 'ask')} />}
        </ul>
      )}
      {typed && !found.length && !other && <p role="status" className="px-4 py-3 md:px-5 text-muted-foreground text-sm">{t(isLeftOut(typed) ? 'models.addNothing' : 'models.addNone')}</p>}
    </SettingsSection>
  );
}
