import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Info, ListChecks, Upload } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useRef, useState } from 'react';
import { DEFAULT_METHOD, methods, type Method, type Suite } from '../../retrieval/types';
import { parseSuite, type EvaluationResult } from '../../retrieval/benchmark';
import { fixtures } from '../../retrieval/fixtures';
import { TEST_QUESTIONS, TEST_RESULTS } from '../../retrieval/test-results';
import { useI18n } from '../i18n';
import { settingsQuery, useSaveSettings } from '../settings-api';
import { ChoiceRows } from './choice-rows';
import { Fact } from './icon-fact';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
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

export default function RetrievalSettings() {
  const { t } = useI18n();
  const settings = useQuery(settingsQuery);
  const save = useSaveSettings();
  const [open, setOpen] = useState(false);
  const method = settings.data?.values['retrieval.method'] ?? DEFAULT_METHOD;
  return <>
    <SettingsSection title={t('retrieval.method')} description={t('retrieval.scope')}>
      <ChoiceRows label={t('retrieval.method')} value={method} disabled={!settings.data || save.isPending} onChange={(next) => save.mutate({ 'retrieval.method': next })}
        choices={methods.map((item) => {
          const right = TEST_RESULTS[item];
          return {
            value: item, title: t(`retrieval.${item}`), hint: t(`retrieval.${item}Best`),
            end: <>
              {item === DEFAULT_METHOD && <Badge variant="secondary">{t('retrieval.default')}</Badge>}
              {right !== undefined && <Fact icon={ListChecks} part={right / TEST_QUESTIONS} text={t('retrieval.score', { n: right, total: TEST_QUESTIONS })} tip={t('retrieval.scoreTip', { n: right, total: TEST_QUESTIONS })} />}
              <Fact icon={Info} tip={t(`retrieval.${item}Hint`)} />
            </>,
          };
        })} />
      {(settings.isError || save.isError) && <p className="p-4 text-destructive text-sm md:px-5" role="alert">{t('retrieval.saveError')}</p>}
    </SettingsSection>
    <details className="group/bench settings-section" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="flex w-fit cursor-pointer list-none flex-wrap items-center gap-2 rounded-sm focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 transition-transform group-open/bench:rotate-90 motion-reduce:transition-none" />
        <h3 className="font-semibold text-base tracking-tight">{t('retrieval.advanced')}</h3>
        <span className="text-muted-foreground text-sm">{t('retrieval.advancedHint')}</span>
      </summary>
      <div className="mt-2"><Benchmarks /></div>
    </details>
  </>;
}

function Benchmarks() {
  const { t } = useI18n();
  const ids = useId();
  const [choice, choose] = useState(0);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const custom = drafts[choice] ?? '';
  const edit = (text: string) => setDrafts(last => ({ ...last, [choice]: text }));
  const [k, cutoff] = useState(3);
  const [run, setRun] = useState<{ suite: Suite; metadata?: object; results: Partial<Record<Method, EvaluationResult>> }>();
  const [state, setState] = useState<'idle' | 'running' | 'invalid' | 'failed' | 'complete'>('idle');
  const file = useRef<HTMLInputElement>(null);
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
    <div className="space-y-3 p-4 md:px-5 text-sm">
      <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 basis-48 gap-1"><span id={`${ids}-suite`}>{t('retrieval.suite')}</span>
          <Select disabled={busy} value={String(choice)} onValueChange={value => { reset(); choose(Number(value)); }}>
            <SelectTrigger aria-labelledby={`${ids}-suite`} className="min-w-0"><SelectValue /></SelectTrigger>
            <SelectContent>
              {fixtures.map((suite, i) => <SelectItem key={suite.name} value={String(i)}>{suite.name}</SelectItem>)}
              <SelectItem value="-1">{t('retrieval.custom')}</SelectItem>
              {fixtures.map((suite, i) => drafts[-2 - i] !== undefined &&
                <SelectItem key={i} value={String(-2 - i)}>{`${t('retrieval.custom')} · ${suite.name}`}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1"><span id={`${ids}-top`}>{t('retrieval.top')}</span>
          <Select disabled={busy} value={String(k)} onValueChange={value => { reset(); cutoff(Number(value)); }}>
            <SelectTrigger aria-labelledby={`${ids}-top`} className="w-24"><SelectValue /></SelectTrigger>
            <SelectContent>{[1, 3, 5, 10].map(n => <SelectItem key={n} value={String(n)}>{String(n)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </fieldset>
      {choice < 0 ? <>
        <label className="block space-y-2">{t('retrieval.edit')}
          <Textarea value={custom} placeholder={'{ "documents": [], "questions": [] }'} spellCheck={false} disabled={busy} className="mt-1 max-h-72 min-h-48 font-mono text-xs"
            onChange={e => { reset(); edit(e.target.value); }} />
        </label>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}><Upload aria-hidden="true" />{t('retrieval.import')}</Button>
        <input ref={file} type="file" aria-label={t('retrieval.import')} accept=".json,application/json" disabled={busy}
          className="hidden" onChange={async event => {
            const chosen = event.target.files?.[0];
            if (!chosen) return;
            event.target.value = '';
            reset();
            setLoadingFile(true);
            try {
              if (chosen.size > maxBytes) throw new Error();
              const text = await chosen.text();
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
