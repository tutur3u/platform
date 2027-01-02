import { useHotkey } from '@tanstack/react-hotkeys';
import { Plus, RefreshCw, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type Panel, useModuleChoice, usePanel } from '../chat/module-panel';
import { ChangeNotice } from '../../components/change-notice';
import { useI18n } from '../../i18n';
import { datasetIcon } from '../../lib/dataset-icons';
import { type Notices, useNotices } from '../../lib/use-notices';
import { onChange, onClear } from '../../this-mac';
import type { Collection } from '../../types';
import type { Icon } from '../../../../../src/page/icons';
import {
  bringBack,
  type Catalogue,
  listRecords,
  type Tell,
  type Undo,
} from './calls';
import { type Draft, recordDraft } from './draft';
import { LostDraft, RecordForm } from './form';
import { RecordList } from './list';
import { words, wordsFor } from './words';

/** Lumen makes these by itself. Nobody adds a record to them by hand. */
const OWN = new Set(['mind-library', 'mind-profile']);
const isOpenTo = ({ id }: Collection) => !OWN.has(id);

/** No record, query or open panel survives a lock or an account change. What is typed in the form survives a lock. */
export function RecordsPage() {
  const [turn, setTurn] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const restart = useCallback(() => setTurn((n) => n + 1), []);
  useLayoutEffect(() => {
    const clear = onClear(() => {
      setWaiting(true);
      restart();
    });
    const changed = onChange(() => setWaiting(false));
    return () => {
      clear();
      changed();
    };
  }, [restart]);
  // Above the list, which is read anew after each change. Undo is still there after a lock.
  const notices = useNotices<Undo>();
  return waiting ? null : (
    <Records key={turn} restart={restart} notices={notices} />
  );
}

function Records({
  restart,
  notices,
}: {
  restart: () => void;
  notices: Notices<Undo>;
}) {
  const { say } = notices;
  const { language, collectionName, t } = useI18n();
  const text = words[language];
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(recordDraft.kept);
  const [isUndoing, setIsUndoing] = useState(false);
  const [query, search] = useModuleChoice('records-search', '');
  const [kind, choose] = useModuleChoice('records-kind', '');
  const [catalogue, setCatalogue] = useState<Catalogue | null>();
  const fail = useCallback(() => setCatalogue(null), []);
  useHotkey('Mod+F', () => input.current?.select(), { ignoreInputs: false });
  /** In place, so an open form and what it says stay. */
  const readAgain = () => void listRecords().then(setCatalogue, () => {});
  useEffect(() => {
    let here = true;
    void listRecords().then(
      (value) => {
        if (here) setCatalogue(value);
      },
      () => {
        if (here) fail();
      }
    );
    return () => {
      here = false;
    };
  }, [fail]);

  const active = catalogue?.collections.some((item) => item.id === kind)
    ? kind
    : '';
  const addTo = catalogue?.collections.find((item) =>
    active ? item.id === active && isOpenTo(item) : isOpenTo(item)
  );
  const add = useCallback(
    (collectionId: string) => {
      say(undefined);
      setDraft({ collectionId, id: null, base: {}, typed: {} });
    },
    [say]
  );
  const opened = useRef(draft);
  opened.current = draft;
  const changed = (word?: 'added' | 'saved' | 'undone') => {
    say(word && { text: text[word] });
    // Someone may have opened a form meanwhile. It comes back with the list.
    if (opened.current && !recordDraft.kept()) recordDraft.keep(opened.current);
    restart();
  };
  const failed = (code: string) =>
    say({ text: wordsFor(code, language), isProblem: true });
  const onSend = (): Tell => {
    const isSame = notices.begin();
    return {
      saved(word) {
        if (!isSame()) return;
        // Only its own success closes a form.
        opened.current = null;
        setDraft(null);
        changed(word);
      },
      removed(undo) {
        if (!isSame()) return;
        notices.offer({ text: text.removed, undo });
        changed();
      },
      failed: (code) => isSame() && failed(code),
      unsure: () => isSame() && readAgain(),
    };
  };
  const undo = async (deleted: Undo) => {
    if (isUndoing) return;
    setIsUndoing(true);
    const isSame = notices.begin();
    const code = await bringBack(deleted);
    setIsUndoing(false);
    // Another account is there by now.
    if (!isSame()) return;
    // Undo stays there, unless it worked or can never work.
    const isOver = code === 'history_deleted_version' || code === 'not_found';
    if (code === null || isOver) notices.drop(deleted);
    if (code === null) changed('undone');
    else if (code !== 'cancelled') failed(code);
    if (code === 'unknown') readAgain();
  };
  const panel = useMemo<Panel | undefined>(() => {
    if (!catalogue) return;
    const rows = catalogue.collections.map((item) => ({
      id: 'kind-' + item.id,
      text: collectionName(item),
      icon: datasetIcon(item).name as Icon,
    }));
    return {
      part: 'records',
      ...(addTo
        ? {
            create: {
              id: 'add-record',
              text: text.add,
            },
            add: () => add(addTo.id),
          }
        : {}),
      groups: [
        {
          id: 'kinds',
          text: text.collection,
          rows: [
            {
              id: 'records-all',
              text: t('graph.allCollections'),
              icon: 'Layers' as const,
            },
            ...rows,
          ],
        },
      ],
      selected: active ? 'kind-' + active : 'records-all',
      open(id) {
        if (id === 'records-all') choose('');
        else if (rows.some((row) => row.id === id)) choose(id.slice(5));
      },
    };
  }, [catalogue, active, add, addTo, collectionName, t, text, choose]);
  usePanel(panel);
  const target = catalogue?.collections.find(
    (item) => item.id === draft?.collectionId
  );
  /** The form keeps what is typed, so it is still there without the form. */
  const lost = draft && !target && catalogue ? recordDraft.kept() : null;
  const filtered = useMemo(() => {
    if (!active || !catalogue) return catalogue;
    return {
      ...catalogue,
      records: catalogue.records.filter((row) => row.collectionId === active),
    };
  }, [active, catalogue]);
  const q = query.trim();
  const clear = () => {
    choose('');
    search('');
    input.current?.focus();
  };
  return (
    <section className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-3 p-3 sm:p-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 flex-1 truncate font-semibold text-lg">
          {text.title}
          {active && panel && (
            <span className="ml-2 text-muted-foreground text-sm">
              {
                panel.groups[0]?.rows.find((row) => row.id === panel.selected)
                  ?.text
              }
            </span>
          )}
        </h1>
        {(q || active) && (
          <Button type="button" variant="ghost" size="sm" onClick={clear}>
            {t('graph.clearFilters')}
          </Button>
        )}
        {addTo && (
          <Button
            type="button"
            size="sm"
            title={text.addTo.replace('{name}', collectionName(addTo))}
            onClick={() => add(addTo.id)}
          >
            <Plus aria-hidden="true" className="size-4" />
            {text.add}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={text.refresh}
          title={text.refresh}
          onClick={restart}
        >
          <RefreshCw aria-hidden="true" className="size-4" />
        </Button>
      </header>
      <ChangeNotice
        notices={notices}
        label={text.undo}
        isBusy={isUndoing}
        onUndo={(deleted) => void undo(deleted)}
      />
      {draft && target && catalogue && (
        <RecordForm
          key={`${draft.id}/${draft.collectionId}`}
          first={draft}
          collection={target}
          collections={catalogue.collections.filter(isOpenTo)}
          records={catalogue.records}
          onCollection={add}
          onSend={onSend}
          onClose={() => setDraft(null)}
        />
      )}
      {lost && (
        <LostDraft
          draft={lost}
          onDiscard={() => {
            recordDraft.keep(null);
            setDraft(null);
          }}
        />
      )}
      {catalogue === null ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>{text.failed}</p>
          <Button variant="outline" onClick={restart}>
            {text.retry}
          </Button>
        </div>
      ) : filtered ? (
        <>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={input}
              type="search"
              aria-label={text.search}
              placeholder={text.search}
              className="pl-9"
              maxLength={200}
              value={query}
              onChange={(event) => search(event.target.value)}
            />
          </div>
          <RecordList
            key={JSON.stringify([active, q])}
            q={q}
            catalogue={filtered}
            fail={fail}
            onEdit={(item) => {
              say(undefined);
              setDraft({
                collectionId: item.collectionId,
                id: item.id,
                base: item.data,
                typed: {},
              });
            }}
            onSend={onSend}
          />
        </>
      ) : (
        <p role="status">{text.loading}</p>
      )}
    </section>
  );
}
