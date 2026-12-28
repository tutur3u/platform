import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { type ReactNode, useEffect, useState } from 'react';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { onClear } from '../../this-mac';
import { useModuleChoice } from '../chat/module-panel';
import { graphKeys, wholeKey, wholeQuery, youQuery } from './calls';
import { GraphMap } from './map';
import { isGone, useWords, wordFor } from './words';

/** The records of the project and how they are linked. It only reads. */
export function GraphPage() {
  const client = useQueryClient();
  const [turn, setTurn] = useState(0);
  useEffect(
    () =>
      // A lock or another account: nothing of what was read stays, in the store or on the page.
      onClear(() => {
        client.removeQueries({ queryKey: graphKeys.all });
        setTurn((before) => before + 1);
      }),
    [client]
  );
  const reopen = () => {
    client.removeQueries({ queryKey: graphKeys.all });
    setTurn((before) => before + 1);
  };
  return <OpenGraph key={turn} reopen={reopen} />;
}

function OpenGraph({ reopen }: { reopen: () => void }) {
  const client = useQueryClient();
  const word = useWords();
  const { t } = useI18n();
  const [collection, setCollection] = useModuleChoice('graph-collection', '');
  const whole = useQuery(wholeQuery(collection || undefined));
  // It never starts the engine, so it is asked once the map is there.
  const you = useQuery({ ...youQuery, enabled: whole.isSuccess });
  // A missing identity is optional. A missing project retires the entire map,
  // even if a background refresh succeeds before the person tries again.
  const [lost, setLost] = useState<Error | null>(null);
  const gone = lost ?? (isGone(you.error) ? you.error : null);
  useEffect(() => {
    if (!gone || lost) return;
    setLost(gone);
    void client.invalidateQueries({ queryKey: wholeKey });
  }, [client, gone, lost]);
  if (gone)
    return (
      <Frame>
        <Message title={word(wordFor(gone))} again={reopen} />
      </Frame>
    );
  if (whole.isError && (isGone(whole.error) || !whole.data))
    return (
      <Frame>
        <Message
          title={word(wordFor(whole.error))}
          again={() => (collection ? setCollection('') : void whole.refetch())}
        />
      </Frame>
    );
  if (!whole.data)
    return (
      <Frame>
        <p role="status" className="sr-only">
          {word('loading')}
        </p>
        <Skeleton className="min-h-80 flex-1 rounded-lg" />
      </Frame>
    );
  if (!whole.data.graph.nodes.length && !collection)
    return (
      <Frame>
        <Message title={word('noRecords')} hint={word('noRecordsHint')}>
          <a href="#/chat/records" className="mt-2 text-info text-sm underline">
            {t('chat.app.part.records')}
          </a>
        </Message>
      </Frame>
    );
  return (
    <Frame>
      {whole.isError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
        >
          {word(wordFor(whole.error))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void whole.refetch()}
          >
            {word('again')}
          </Button>
        </div>
      )}
      <GraphMap
        read={whole.data}
        you={you.data ?? undefined}
        collection={collection}
        onCollection={setCollection}
      />
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Page className="relative flex min-h-full flex-col gap-3 md:h-full">
      <PageTitle>{t('graph.title')}</PageTitle>
      {children}
    </Page>
  );
}

function Message({
  title,
  hint,
  again,
  children,
}: {
  children?: ReactNode;
  title: string;
  hint?: string;
  again?: () => void;
}) {
  const word = useWords();
  return (
    <div
      role={again ? 'alert' : undefined}
      className="flex min-h-80 flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center"
    >
      <p className="max-w-md font-medium">{title}</p>
      {hint && <p className="max-w-sm text-muted-foreground text-sm">{hint}</p>}
      {children}
      {again && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={again}
        >
          {word('again')}
        </Button>
      )}
    </div>
  );
}
