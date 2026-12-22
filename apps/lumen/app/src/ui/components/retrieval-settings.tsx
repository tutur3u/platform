import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useRef, useState } from 'react';
import { methods, type Method, type Suite } from '../../retrieval/types';
import { parseSuite, type EvaluationResult } from '../../retrieval/benchmark';
import { fixtures } from '../../retrieval/fixtures';
import { useI18n } from '../i18n';
import { settingsQuery, useSaveSettings } from '../settings-api';
import { SettingsSection } from './settings-section';
import { BenchmarkResults } from './benchmark-results';

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const maxBytes = 2_000_000;
const select = 'max-w-full min-w-0 rounded-md border bg-background px-2 py-2 text-sm';

export default function RetrievalSettings() {
  const { t } = useI18n();
  const group = useId();
  const settings = useQuery(settingsQuery);
  const save = useSaveSettings();
  const method = settings.data?.values['retrieval.method'] ?? 'classic';
  return <>
    <SettingsSection title={t('retrieval.method')} description={t('retrieval.scope')}>
      <fieldset disabled={!settings.data || save.isPending} aria-label={t('retrieval.method')}>
        {methods.map(item => (
          <label className="flex cursor-pointer items-start gap-3 p-4 hover:bg-muted/40 has-checked:bg-primary/5" key={item}>
            <input className="mt-1 accent-primary" type="radio" name={group} checked={method === item}
              onChange={() => save.mutate({ 'retrieval.method': item })} />
            <span className="flex flex-col gap-1 text-sm">
              <strong>{t(`retrieval.${item}`)}</strong>
              <span className="text-muted-foreground">{t(`retrieval.${item}Hint`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {(settings.isError || save.isError) && <p className="p-3 text-destructive text-sm" role="alert">{t('retrieval.saveError')}</p>}
    </SettingsSection>
    <Benchmarks />
  </>;
}

function Benchmarks() {
  const { t } = useI18n();
  const [choice, choose] = useState(0);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const custom = drafts[choice] ?? '';
  const edit = (text: string) => setDrafts(last => ({ ...last, [choice]: text }));
  const [k, cutoff] = useState(3);
  const [run, setRun] = useState<{ suite: Suite; metadata?: object; results: Partial<Record<Method, EvaluationResult>> }>();
  const [state, setState] = useState<'idle' | 'running' | 'invalid' | 'failed' | 'complete'>('idle');
  const worker = useRef<Worker | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [loadingFile, setLoadingFile] = useState(false);
  const busy = state === 'running' || loadingFile;
  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    window.clearTimeout(timer.current);
  };
  useEffect(() => () => stop(), []);
  function reset() {
    stop();
    setRun(undefined);
    setState('idle');
  }
  function read() {
    try {
      if (choice < 0 && new Blob([custom]).size > maxBytes) throw new Error();
      return parseSuite(choice < 0 ? JSON.parse(custom) : fixtures[choice]);
    } catch {
      setState('invalid');
    }
  }
  function start() {
    reset();
    const suite = read();
    if (!suite) return;
    setRun({ suite, results: {} });
    setState('running');
    const fail = () => { stop(); setState('failed'); };
    try {
      const current = new Worker('/assets/worker.js', { type: 'module' });
      worker.current = current;
      timer.current = window.setTimeout(fail, 60_000);
      current.onerror = () => { if (worker.current === current) fail(); };
      current.onmessage = ({ data }) => {
        if (current !== worker.current) return;
        if (data.failed) return fail();
        if (data.done) { setRun(last => last && { ...last, metadata: data.metadata }); stop(); setState('complete'); return; }
        setRun(last => last && { suite, results: { ...last.results, [data.method]: data.result } });
      };
      current.postMessage({ suite, k });
    } catch { fail(); }
  }
  return <SettingsSection title={t('retrieval.bench')} description={t('retrieval.local')}>
    <div className="space-y-3 p-4 text-sm">
      <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1">{t('retrieval.suite')}
          <select className={select} value={choice} onChange={e => { reset(); choose(Number(e.target.value)); }}>
            {fixtures.map((suite, i) => <option key={suite.name} value={i}>{suite.name}</option>)}
            <option value={-1}>{t('retrieval.custom')}</option>
            {fixtures.map((suite, i) => drafts[-2 - i] !== undefined &&
              <option key={i} value={-2 - i}>{t('retrieval.custom')} · {suite.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">{t('retrieval.top')}
          <select className={select} value={k} onChange={e => { reset(); cutoff(Number(e.target.value)); }}>
            {[1, 3, 5, 10].map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
      </fieldset>
      {choice < 0 ? <>
        <label className="block space-y-2">{t('retrieval.edit')}
          <Textarea value={custom} spellCheck={false} disabled={busy} className="mt-1 max-h-72 min-h-48 font-mono text-xs"
            onChange={e => { reset(); edit(e.target.value); }} />
        </label>
        <input type="file" aria-label={t('retrieval.import')} accept=".json,application/json" disabled={busy}
          className="max-w-full text-xs" onChange={async event => {
            const file = event.target.files?.[0];
            if (!file) return;
            event.target.value = '';
            reset();
            setLoadingFile(true);
            try {
              if (file.size > maxBytes) throw new Error();
              const text = await file.text();
              parseSuite(JSON.parse(text));
              edit(text);
            } catch { setState('invalid'); } finally { setLoadingFile(false); }
          }} />
        <p className="text-muted-foreground">{t('retrieval.format')}</p>
      </> : <p className="text-muted-foreground">{t('retrieval.size', {
        docs: fixtures[choice]!.documents.length, cases: fixtures[choice]!.cases.length,
      })}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={loadingFile} onClick={busy ? reset : start}>{t(busy ? 'retrieval.stop' : 'retrieval.run')}</Button>
        {!busy && choice >= 0 && <Button size="sm" variant="outline" onClick={() => {
          reset();
          const slot = -2 - choice;
          setDrafts(last => ({ ...last, [slot]: last[slot] ?? JSON.stringify(fixtures[choice], null, 2) }));
          choose(slot);
        }}>{t(drafts[-2 - choice] === undefined ? 'retrieval.duplicate' : 'retrieval.resume')}</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => {
          const suite = read();
          if (suite) download('lumen-suite.json', suite);
        }}>{t('retrieval.export')}</Button>
        {state === 'complete' && run && <Button size="sm" variant="outline" onClick={() =>
          download('lumen-results.json', { schema: 1, baseline: 'input order', vectors: false, k, ...run })
        }>{t('retrieval.results')}</Button>}
      </div>
      {state === 'complete' && run && <p className="text-muted-foreground">{t('retrieval.exportNotice')}</p>}
      {state !== 'idle' && <p role="status" className={state === 'invalid' || state === 'failed' ? 'text-destructive' : ''}>
        {t(`retrieval.${state}`, { n: Object.keys(run?.results ?? {}).length })}
      </p>}
    </div>
    {run && <BenchmarkResults {...run} k={k} />}
  </SettingsSection>;
}
