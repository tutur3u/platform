import { useHotkey } from '@tanstack/react-hotkeys';
import { RefreshCw, Search } from '@tuturuuu/icons/lucide';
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
import { useI18n } from '../../i18n';
import { onChange, onClear } from '../../this-mac';
import { type Catalogue, listRecords } from './calls';
import { RecordList } from './list';
import { words } from './words';

/** No record, query or open panel survives a lock or an account change. */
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
  return waiting ? null : <Records key={turn} restart={restart} />;
}

function Records({
  restart,
  onAdd,
}: {
  restart: () => void;
  onAdd?: (collectionId: string) => void;
}) {
  const { language, collectionName, t } = useI18n();
  const text = words[language];
  const input = useRef<HTMLInputElement>(null);
  const [query, search] = useModuleChoice('records-search', '');
  const [kind, choose] = useModuleChoice('records-kind', '');
  const [catalogue, setCatalogue] = useState<Catalogue | null>();
  const fail = useCallback(() => setCatalogue(null), []);
  useHotkey('Mod+F', () => input.current?.select(), { ignoreInputs: false });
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
  const panel = useMemo<Panel | undefined>(() => {
    if (!catalogue) return;
    const rows = catalogue.collections.map((item) => ({
      id: 'kind-' + item.id,
      text: collectionName(item),
      letters: Array.from(collectionName(item))[0],
    }));
    return {
      part: 'records',
      ...(onAdd && active
        ? {
            create: {
              id: 'add-record',
              text: language === 'vi' ? 'Thêm bản ghi' : 'Add record',
            },
            add: () => onAdd(active),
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
              letters: '∞',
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
  }, [catalogue, active, onAdd, language, collectionName, t, text, choose]);
  usePanel(panel);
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
          />
        </>
      ) : (
        <p role="status">{text.loading}</p>
      )}
    </section>
  );
}
