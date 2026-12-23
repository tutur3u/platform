import { FileCode2, NotebookText } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { Markdown } from '../markdown';
import { WikilinkTextarea } from '../wikilink-textarea';
import { EntryContext } from './context';

const PageEditor = lazy(() => import('../../routes/notes/page-editor'));

/** The long text of a record, written as it reads. Its Markdown is one press away. */
export function EntryEditor({ id, label, entry, collection, text, required, onChange }: {
  id: string; label: string; entry?: string; collection: string; text: string; required: boolean; onChange: (text: string) => void;
}) {
  const { t } = useI18n();
  const [source, setSource] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const place = useMemo(() => ({ entry, collection, depth: 0 }), [entry, collection]);
  const change = (next: boolean) => { setSource(next); requestAnimationFrame(() => document.getElementById(id)?.focus()); };
  if (source) return (
    <div className="space-y-2">
      <Button type="button" size="sm" variant="ghost" className="-ml-2" onClick={() => change(false)}><NotebookText aria-hidden="true" />{t('notes.rich')}</Button>
      <WikilinkTextarea id={id} rows={12} aria-label={label} value={text} required={required} placeholder={t('input.longtext')} className="min-h-40 font-mono text-sm" onValueChange={onChange} />
    </div>
  );
  return (
    <EntryContext value={place}>
      {/* Whatever moves the focus to the field by its id moves it into the page, also while the page is still being opened. */}
      <div id={id} ref={box} tabIndex={-1} className="rounded-lg border bg-background px-2 outline-none focus-within:border-ring"
        onFocus={(event) => { if (event.target === event.currentTarget) box.current?.querySelector<HTMLElement>('.lumen-note')?.focus(); }}>
        <Suspense fallback={<div className="min-h-40 py-3"><Markdown text={text} record /></div>}>
          <PageEditor value={text} label={label} wanted={box} onChange={onChange}
            tools={<Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('notes.markdown')} title={t('notes.markdown')} onClick={() => change(true)}><FileCode2 aria-hidden="true" className="size-4" /></Button>} />
        </Suspense>
      </div>
    </EntryContext>
  );
}
