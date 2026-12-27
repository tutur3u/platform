import { ChevronRight, Clock, Pencil, Plug, Plus, Search, Trash2, UserRound } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type ReactNode, useId, useState } from 'react';
import type { Entry, Kind, Library } from '../../../studio/types';
import { useI18n } from '../../i18n';
import { foldSearch } from '../../lib/settings-search';
import { useDates } from '../date-text';
import { Fact, Facts, IconButton } from '../icon-fact';
import { SettingsSection } from '../settings-section';
import { useStudioRemove } from './api';
import { useAttribution } from './attribution-text';
import { startDraft } from './draft';
import { Editor } from './editor';
import { Markdown } from '../markdown';
import { settles } from '../../lib/list-motion';
import './entries.css';

const SOURCES = { user: UserRound, mcp: Plug, unknown: Clock };
/** Shorter lists are read faster than searched. */
const FEW = 4;

/** Saved memories or skills: one compact row each, which opens the full text in place. */
export function Entries({ library, kind, title, hint, retry }: {
  library: Library; kind: Kind; title: string; hint: string; retry?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState<ReturnType<typeof startDraft>>();
  const [query, setQuery] = useState('');
  const { remove, pending } = useStudioRemove();
  const edit = (item?: Entry) => setDraft(startDraft(library.revision, item));
  const entries = library.entries.filter((entry) => entry.kind === kind);
  const searchable = entries.length > FEW;
  const needle = searchable ? foldSearch(query) : '';
  const shown = needle ? entries.filter((item) => foldSearch(`${item.title} ${item.body}`).includes(needle)) : entries;
  return (
    <SettingsSection id={`${kind}-saved`} title={title} description={hint} action={
      <Button id={id} type="button" size="sm" onClick={() => edit()}><Plus aria-hidden="true" />{t(`studio.${kind}New`)}</Button>
    }>
      {searchable && <div className="relative p-3">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={query} placeholder={t('app.find')} aria-label={t(`studio.${kind}Search`)} autoComplete="off"
          className="h-9 pl-9" onChange={(event) => setQuery(event.target.value)} />
      </div>}
      {shown.length ? <ul ref={settles} className="model-rows">
        {shown.map((item) => <Row key={item.id} item={item} actions={<>
          <IconButton label={t('studio.edit', { name: item.title })} icon={Pencil} onClick={() => edit(item)} />
          <IconButton label={t('studio.delete', { name: item.title })} icon={Trash2} disabled={pending}
            onClick={() => remove(item, library.revision, () => document.getElementById(id)?.focus())} />
        </>} />)}
      </ul> : <p role={entries.length ? 'status' : undefined} className="p-6 text-center text-muted-foreground text-sm">{t(entries.length ? 'studio.noMatch' : `studio.${kind}Empty`)}</p>}
      {draft && <Editor kind={kind} initial={draft} library={library} retry={retry} close={() => setDraft(undefined)} />}
    </SettingsSection>
  );
}

function Row({ item, actions }: { item: Entry; actions: ReactNode }) {
  const id = useId();
  const dates = useDates();
  const byline = useAttribution()(item);
  const [open, setOpen] = useState(false);
  const line = item.body.trim().split('\n', 1)[0]!;
  const source = item.updatedAt === item.createdAt ? item.origin : item.editedBy ?? 'unknown';
  return (
    <li>
      <div className="model-row">
        <button type="button" className="entry-open" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <ChevronRight aria-hidden="true" className="entry-mark" />
          <span className="entry-text"><span className="font-medium">{item.title}</span>
            {!open && line !== item.title && <span className="text-muted-foreground">{line}</span>}</span>
        </button>
        <Facts label={item.title}><Fact first icon={SOURCES[source]} text={dates.exact(item.updatedAt)} tip={byline} /></Facts>
        <div className="model-row-actions">{actions}</div>
      </div>
      <div id={id} hidden={!open} className="entry-full">
        <Markdown text={item.body} />
        <p className="text-muted-foreground text-xs">{byline}</p>
      </div>
    </li>
  );
}
