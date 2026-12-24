import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CheckCircle2, Cpu, FileUp, FolderPlus, MessageSquarePlus, NotebookPen, Shapes } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { lazy, type ReactNode, Suspense, useEffect, useId, useRef, useState } from 'react';
import { type Scenario, SCENARIOS } from '../../../guide/scenario-catalog';
import { api } from '../../api';
import { CodeQuestions } from '../../components/code-questions';
import { OtherData } from '../../components/other-data';
import { Page } from '../../components/page';
import { useAddFiles, usePickSource } from '../../components/source-intake';
import { setupQuery } from '../../guide-api';
import { useI18n } from '../../i18n';
import { loadPages } from '../../lib/load-pages';
import { samplesQuery } from '../../samples-api';
import { capture, useMindChanged } from '../../mind-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { addWithChat } from '../../window-chat';

const SamplePacks = lazy(() => loadPages().then(({ SamplePacks }) => ({ default: SamplePacks })));

/** What a new Lumen opens on. `again` is true when it was opened from the Guide. */
export function StartView({ again, examples: opened }: { again: boolean; examples: boolean }) {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const settings = useSettingsNavigation();
  const changed = useMindChanged();
  const connected = useQuery(setupQuery).data?.model;
  const { pick, busy, typing } = usePickSource();
  const files = useAddFiles();
  const input = useRef<HTMLInputElement>(null);
  const [examples, setExamples] = useState(opened);
  const [note, setNote] = useState(false);
  const samples = Boolean(useQuery(samplesQuery).data?.packs.length);
  /** Drawn from its first use on. */
  const [packs, setPacks] = useState<boolean>();
  const examplesId = useId();
  const home = () => { if (again) void navigate({ to: '/home', replace: true }); };
  const skip = useMutation({
    mutationFn: () => api('/api/guide/setup', { method: 'POST' }),
    onSuccess: changed,
    onError: (error) => toast.error(errorMessage(error)),
  });
  // Without a chooser on this computer, Sources takes the path of a folder instead.
  useEffect(() => { if (typing) void navigate({ to: '/explorer/sources' }); }, [typing, navigate]);
  return (
    <Page className="space-y-6 pb-24 md:pb-24">
      <header className="space-y-2">
        <h1 className="font-semibold text-2xl tracking-tight md:text-3xl">{t('start.title')}</h1>
        <p className="max-w-2xl text-muted-foreground md:text-lg">{t('start.body')}</p>
      </header>
      <CodeQuestions />
      <OtherData />
      <section aria-labelledby="start-choose" className="max-w-6xl space-y-3">
        <h2 id="start-choose" className="font-semibold text-lg">{t('start.choose')}</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <Choice icon={<FolderPlus />} title={t('start.add')} hint={t('start.addHint')}>
            <Button className="w-full" disabled={busy} onClick={() => pick('folder', home)}>{t('start.folder')}</Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" disabled={files.isPending} onClick={() => input.current?.click()}><FileUp aria-hidden="true" />{t('start.files')}</Button>
              <Button variant="outline" onClick={() => setNote(true)}><NotebookPen aria-hidden="true" />{t('start.note')}</Button>
            </div>
            <Button variant="outline" className="w-full" onClick={() => addWithChat()}><MessageSquarePlus aria-hidden="true" />{t('adding.do')}</Button>
          </Choice>
          <Choice icon={<Cpu />} title={t('start.ai')} hint={t('start.aiHint')}>
            {connected && <p className="flex items-center gap-2 text-sm"><CheckCircle2 aria-hidden="true" className="size-4 text-success" />{t('start.aiOn')}</p>}
            <Button variant="outline" className="w-full" onClick={() => settings.open('models')}>{t(connected ? 'start.aiChange' : 'start.aiDo')}</Button>
          </Choice>
          <Choice icon={<Shapes />} title={t('start.example')} hint={t('start.exampleHint')}>
            {samples && <Button variant="outline" className="w-full" onClick={() => setPacks(true)}>{t('samples.choose')}</Button>}
            <Button variant="outline" className="w-full" aria-expanded={examples} aria-controls={examplesId} onClick={() => setExamples(!examples)}>{t('start.exampleDo')}</Button>
          </Choice>
        </div>
        <div id={examplesId}>{examples && <Examples onAdded={home} />}</div>
      </section>
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 text-muted-foreground text-sm">
        {again ? <Button variant="outline" onClick={home}>{t('start.close')}</Button> : <>
          <Button variant="outline" disabled={skip.isPending} onClick={() => skip.mutate()}>{t('start.skip')}</Button>
          <p>{t('start.again')}</p>
        </>}
      </footer>
      <input ref={input} type="file" multiple hidden onChange={(event) => {
        const chosen = [...event.target.files ?? []];
        event.target.value = '';
        if (chosen.length) files.mutate(chosen, { onSuccess: (added) => { if (added) home(); } });
      }} />
      {packs !== undefined && <Suspense fallback={null}><SamplePacks open={packs} onOpenChange={setPacks} /></Suspense>}
      <Dialog open={note} onOpenChange={setNote}><NewNote onSaved={home} /></Dialog>
    </Page>
  );
}

function NewNote({ onSaved }: { onSaved: () => void }) {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  const [text, setText] = useState('');
  const save = useMutation({
    mutationFn: () => capture(text.trim(), 'note'),
    onSuccess: async () => { await changed(); onSaved(); },
  });
  return (
    <DialogContent>
      <DialogTitle>{t('start.note')}</DialogTitle>
      <DialogDescription>{t('start.noteHint')}</DialogDescription>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (text.trim() && !save.isPending) save.mutate(); }}>
        <Textarea autoFocus rows={7} maxLength={20_000} value={text} aria-label={t('start.note')} placeholder={t('start.notePlaceholder')} onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        {save.error && <p role="alert" className="text-destructive text-sm">{errorMessage(save.error)}</p>}
        <DialogFooter><Button type="submit" disabled={!text.trim() || save.isPending}>{t('app.save')}</Button></DialogFooter>
      </form>
    </DialogContent>
  );
}

function Choice({ icon, title, hint, children }: { icon: ReactNode; title: string; hint: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5">
      <div className="flex items-center gap-3 lg:flex-col lg:items-start lg:gap-4">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted [&_svg]:size-5">{icon}</span>
        <h3 id={id} className="font-semibold text-base">{title}</h3>
      </div>
      <p className="-mt-2 text-muted-foreground text-sm lg:-mt-3">{hint}</p>
      <div className="mt-auto space-y-2">{children}</div>
    </section>
  );
}

const size = (item: Scenario, language: 'en' | 'vi') => item.collections.reduce((sum, { records }) => sum + records[language].length, 0);

/** One press adds an example. Its records are ordinary ones and can be changed or deleted. */
function Examples({ onAdded }: { onAdded: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const navigate = useNavigate();
  const changed = useMindChanged();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const create = useMutation({
    mutationFn: (item: Scenario) => api<{ collectionId: string }>('/api/guide/scenario', { method: 'POST', body: { id: item.id, locale: language } }),
    onSuccess: async ({ collectionId }, item) => {
      await changed();
      onAdded();
      toast.success(t('start.added', { name: item.title[language] }), {
        action: { label: t('start.open'), onClick: () => void navigate({ to: '/c/$collectionId', params: { collectionId } }) },
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5">
      <h3 ref={heading} className="font-semibold text-base">{t('start.examples')}</h3>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SCENARIOS.map((item) => <li key={item.id}>
          <button type="button" disabled={create.isPending} onClick={() => create.mutate(item)}
            className="flex h-full w-full flex-col gap-1 rounded-lg border p-4 text-left transition-colors hover:border-ring hover:bg-accent">
            <span className="font-medium">{item.title[language]}</span>
            <span className="text-muted-foreground text-sm">{item.description[language]}</span>
            <span className="mt-auto pt-2 text-muted-foreground text-xs">{t('start.count', { n: size(item, language) })}</span>
          </button>
        </li>)}
      </ul>
    </div>
  );
}
