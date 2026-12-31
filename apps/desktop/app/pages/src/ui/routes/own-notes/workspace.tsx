import { openWebsite } from '../../places/workspace-source';
import { call } from '../../this-mac';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Source } from '../../../../../src/shared/places/contract';
import { hasSide, useSide } from '../../app/side';
import { FormattedText, textSchema, toPage } from '../../components/formatted-text';
import { Loading } from '../../components/loading';
import { Page } from '../../components/page';
import { useI18n } from '../../i18n';
import { NotesAside } from './notes-aside';
import { OwnStore } from '../chat/own-store';
import { NotesProblem, problemKey } from './read-problem';
import { rowsOf, type Tab } from './rows';
import { sideOf } from './side-list';

const schema = textSchema();
type Props = { source: Source };

export function WorkspaceNotes(props: Props) {
  return <OwnStore key={props.source.place.word}><Reader {...props} /></OwnStore>;
}

function Reader({ source }: Props) {
  const { t, language } = useI18n();
  const [archive, setArchive] = useState(false);
  const [tab, setTab] = useState<Tab>('inbox');
  const [typed, setTyped] = useState('');
  const [selected, select] = useState<string>();
  const [failed, setFailed] = useState(false);
  const website = async () => {
    setFailed(!(await openWebsite('notes', name => call(name))));
  };
  const search = useRef<HTMLInputElement>(null);
  const query = useQuery({
    queryKey: ['workspace-notes', source.place.word],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      if (source.place.is !== 'workspace') throw new Error('Expected workspace');
      const result = await source.list('notes');
      signal.throwIfAborted();
      if (result.is !== 'here') throw new NotesProblem(result);
      if (result.value.next !== null)
        throw new Error('Notes unavailable');
      return result.value.rows;
    },
  });
  const { refetch } = query;
  useEffect(() => source.onNews(() => void refetch()), [source, refetch]);
  const data = query.isError ? undefined : query.data;
  const limited = useMemo(() => {
    if (!data) return false;
    const archived = data.filter(row => row.fields.archived).length;
    return archived >= 1000 || data.length - archived >= 1000;
  }, [data]);
  const entries = useMemo(() => data?.map(({ id, fields }) => {
    const locked = fields.locked === true;
    const text = !locked && typeof fields.text === 'string' ? fields.text : '';
    const title = typeof fields.title === 'string' ? fields.title.trim() : '';
    return {
      id,
      archived: fields.archived ? 1 : 0,
      changed_at: Number(fields.at),
      name: locked ? t('ownNotes.lockedName') : fields.hidden
        ? t('ownNotes.hidden') : title || text.slice(0, 100),
      line: title ? text.slice(0, 120) : '',
      words: (title + ' ' + text).toLocaleLowerCase(),
    };
  }), [data, t]);
  const term = typed.trim().toLocaleLowerCase();
  const found = useMemo(() => term
    ? entries?.filter(row => row.words.includes(term)) : undefined, [entries, term]);
  const rows = entries && rowsOf(entries, tab, found);
  const current = data?.find(row => row.id === selected);
  const fault = query.isError ? t(problemKey(query.error)) : undefined;
  const retry = async () => {
    const problem = problemKey(query.error);
    if (problem === 'ownNotes.stopped' || problem === 'ownNotes.signIn')
      await source.tryAgain();
    await refetch();
  };
  const side = useMemo(() => {
    if (!hasSide()) return null;
    const list = sideOf({
      all: entries, found, answers: typed, clears: 0,
      isArchiveOpen: archive, fault, readOnly: true,
    }, { t, language });
    if (list.groups.some(group => group.rows.some(row => row.id === selected)))
      list.selected = selected;
    return list;
  }, [entries, found, typed, archive, fault, selected, t, language]);
  const shared = useSide(side, event => {
    if (event.is === 'open') select(event.id);
    if (event.is === 'fold') setArchive(!event.isFolded);
    if (event.is === 'search') setTyped(event.text);
  });
  const page = useMemo(() => current && !current.fields.locked
    ? toPage(current.fields.content, schema) : null, [current]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm">
        <span><strong>{source.place.name}</strong> · {t('ownNotes.readOnly')}</span>
        {limited && <span role="status">{t('ownNotes.limited')}</span>}
        <Button size="sm" variant="outline" onClick={() => void website()}>{t('ownNotes.web')}</Button>
        {failed && <span role="alert">{t('ownNotes.webFailed')}</span>}
      </div>
      <div className="flex min-h-0 flex-1">
        {!shared && <NotesAside
          rows={rows}
          tab={tab}
          typed={typed}
          isFinding={!!term}
          isOpen={!!current}
          current={current?.id}
          heard=""
          fault={fault}
          searchField={search}
          onTab={setTab}
          onType={setTyped}
          onAgain={() => void retry()}
          onOpen={select}
          canAdd={false}
        />}
        {shared && !current && <Page>
          {!fault && !entries ? <Loading srLabel={t('ownNotes.loading')} />
            : <p role="status">{fault ?? (selected ? t('ownNotes.gone')
              : entries?.length ? t('ownNotes.select') : t('ownNotes.none'))}</p>}
          {fault && (
            <Button size="sm" variant="outline" onClick={() => void retry()}>
              {t('app.retry')}
            </Button>
          )}
        </Page>}
        {current && (
          <section className="min-w-0 flex-1 overflow-y-auto">
            <Page>
              <Button variant="ghost" size="sm" onClick={() => select(undefined)}>
                {t('ownNotes.back')}
              </Button>
              <h2 className="break-words font-semibold text-xl">
                {current.fields.locked ? t('ownNotes.lockedName') :
                  current.fields.title || t('ownNotes.untitled')}
              </h2>
              {page ? (
                <FormattedText
                  key={current.id + current.seen}
                  page={page}
                  label={t('ownNotes.text')}
                  readOnly
                  onWrite={() => {}}
                />
              ) : (
                <p>{t(current.fields.locked ? 'ownNotes.locked' : current.fields.hidden
                  ? 'ownNotes.hidden' : 'ownNotes.closed')}</p>
              )}
            </Page>
          </section>
        )}
      </div>
    </div>
  );
}
