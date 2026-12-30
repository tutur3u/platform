import { useQueryClient } from '@tanstack/react-query';
import { useBlocker, useRouter, useRouterState } from '@tanstack/react-router';
import {
  FileQuestion,
  type LucideIcon,
  Plus,
  Trash2,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import {
  type ComponentType,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { usePlace } from '../app/place';
import { EmptyState } from '../components/empty-state';
import { Loading } from '../components/loading';
import { useI18n } from '../i18n';
import { onChange, onSave } from '../this-mac';
import {
  bringItemBack,
  type ItemApp,
  itemsKey,
  type Kind,
  keeperOf,
  readItem,
  removeItem,
} from './calls';
import { GoLink } from './go-link';
import { type Draft, NotKept, Saver } from './saver';

export interface EditorProps<Content> {
  /** What it starts with. The editor keeps its own state after that. */
  initial: Content;
  /** Every change, also a text that is still being typed. */
  onDraft: (content: Content) => void;
  /** Something that will change the content later. Nobody leaves the item before it is done and saved. */
  onWork?: (work: Promise<unknown>) => void;
}
interface Props<Content> {
  of: ItemApp<Content>;
  icon: LucideIcon;
  editor: ComponentType<EditorProps<Content>>;
  blank: () => Content;
  /** What this app offers beside the title. */
  tools?: ComponentType<{ draft: Draft<Content> }>;
  /** What else can be done while no item is open. */
  beside?: ReactNode;
  /** A line under the title, for a page that goes up to its edge. */
  hasLine?: boolean;
}

type Shown<Content> =
  | { is: 'nothing' | 'loading' | 'missing' | 'newer' | 'broken' | 'locked' }
  | { is: 'failed'; why: NotKept }
  | { is: 'open'; key: number; saver: Saver<Content> };

const NEW = 'new';

/** After a lost answer: whether the item went into the trash all the same. */
async function isGone(
  error: unknown,
  kind: Kind,
  id: string
): Promise<boolean> {
  if (!(error instanceof NotKept) || !['unknown', 'failed'].includes(error.why))
    return false;
  return readItem(kind, id).then(
    (item) => !item || Boolean(item.deleted_at),
    () => false
  );
}

export function useWhy() {
  const { t } = useI18n();
  return useCallback(
    (error: unknown) => {
      const { why, field } =
        error instanceof NotKept ? error : new NotKept('failed');
      if (why === 'not-allowed')
        return t(field === 'id' ? 'office.why.gone' : 'office.why.not-allowed');
      return t(`office.why.${why}`);
    },
    [t]
  );
}

/** One item of an app, by its address. It saves by itself on this Mac. */
export function ItemPage<Content>({
  of,
  icon,
  editor,
  blank,
  tools,
  beside,
  hasLine,
}: Props<Content>) {
  const { t } = useI18n();
  const reason = useWhy();
  const { history } = useRouter();
  const { app, kind } = of;
  const [, wanted] = usePlace();
  // Counts each step to a place. A first save and "New" can both come before the page is drawn again, and then the address looks the same.
  const step = useRouterState({
    select: ({ location }) => location.state.__TSR_index,
  });
  const [shown, setShown] = useState<Shown<Content>>({ is: 'nothing' });
  const now = useRef<Saver<Content>>(undefined);
  const count = useRef(0);
  const [turn, again] = useState(0);
  const signals = useRef(0);

  useEffect(() => {
    const last = now.current;
    // The first save gave a new item its address. It is still the same one.
    if (last && wanted !== undefined && (last.get().id ?? NEW) === wanted)
      return;
    const show = (saver: Saver<Content>) => {
      now.current = saver;
      setShown({ is: 'open', key: ++count.current, saver });
    };
    now.current = undefined;
    if (wanted === undefined) return setShown({ is: 'nothing' });
    if (wanted === NEW)
      return show(new Saver(keeperOf(of), { title: '', content: blank() }));
    let isCurrent = true;
    const heard = signals.current;
    setShown({ is: 'loading' });
    readItem(kind, wanted).then(
      (item) => {
        if (!isCurrent) return;
        if (!item || item.deleted_at) return setShown({ is: 'missing' });
        const opened = of.open(item.content);
        if (opened.is !== 'good') return setShown({ is: opened.is });
        show(
          new Saver(
            keeperOf(of, item),
            { title: item.title, content: opened.content },
            { id: item.id, seen: item.changed_at }
          )
        );
      },
      (error: unknown) => {
        if (!isCurrent) return;
        // The app gave its signal during this reading, so the next one may work.
        if (signals.current !== heard) return again((n) => n + 1);
        setShown({
          is: 'failed',
          why: error instanceof NotKept ? error : new NotKept('failed'),
        });
      }
    );
    return () => {
      isCurrent = false;
    };
  }, [wanted, step, turn, of, kind, blank]);

  useBlocker({
    shouldBlockFn: async () => {
      const saver = now.current;
      if (!saver || (await saver.flush())) return false;
      toast.error(reason(saver.get().failure), {
        description: t('office.stay'),
      });
      return true;
    },
    enableBeforeUnload: () =>
      (now.current?.isUnsaved() || now.current?.isWorking()) ?? false,
  });
  // After an unlock: read what could not be read, and save what could not be saved. What is open stays as it is.
  const isFailed = shown.is === 'failed';
  useEffect(
    () =>
      onChange(() => {
        signals.current += 1;
        if (isFailed) again((n) => n + 1);
        const saver = now.current;
        if (saver?.get().failure && saver.get().failure?.why !== 'not-allowed')
          void saver.flush();
      }),
    [isFailed]
  );
  // Also when the app closes without a change of the address.
  useEffect(() => onSave(async () => now.current?.flush() ?? true), []);
  useEffect(
    () => () => {
      void now.current?.flush();
      // An answer that comes later must not lead back here.
      now.current = undefined;
    },
    []
  );

  const go = (id?: string, replace = false) =>
    (replace ? history.replace : history.push)(`/${app}${id ? `/${id}` : ''}`);
  if (shown.is === 'open') {
    /** Gives the item up. False when another one is open by now, because an answer can come late. */
    const leave = () => {
      shown.saver.stop();
      if (now.current !== shown.saver) return false;
      now.current = undefined;
      return true;
    };
    return (
      <OpenItem
        key={shown.key}
        of={of}
        saver={shown.saver}
        editor={editor}
        tools={tools}
        hasLine={hasLine}
        onAddress={(id, before) => {
          if (history.location.pathname !== `/${app}/${before}`) return;
          // At once. Asked first, it would come after another item that the person has chosen by then.
          history.replace(`/${app}/${id}`, undefined, { ignoreBlocker: true });
        }}
        onClosed={() => {
          if (leave()) go();
        }}
        onReload={() => {
          if (!leave()) return;
          const { doubtful } = shown.saver;
          const { pathname } = history.location;
          if (shown.saver.get().id) again((n) => n + 1);
          else if (!doubtful) go();
          // Its first save got no answer, so the store says whether it is there.
          else
            void readItem(kind, doubtful)
              .then(
                (item) => Boolean(item && !item.deleted_at),
                () => true
              )
              .then((isThere) => {
                if (!now.current && history.location.pathname === pathname)
                  go(isThere ? doubtful : undefined, true);
              });
        }}
      />
    );
  }
  if (shown.is === 'loading') return <Loading className="p-6" />;
  const fresh = (
    <Button asChild>
      <GoLink to={`/${app}/${NEW}`}>
        <Plus aria-hidden="true" />
        {t(`${app}.new`)}
      </GoLink>
    </Button>
  );
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="w-full max-w-lg">
        {shown.is === 'nothing' ? (
          <EmptyState
            page
            icon={icon}
            title={t(`${app}.title`)}
            hint={t(`${app}.hint`)}
          >
            {fresh}
            {beside}
          </EmptyState>
        ) : shown.is === 'failed' ? (
          <EmptyState
            page
            icon={FileQuestion}
            title={t('office.notOpened')}
            hint={reason(shown.why)}
          >
            <Button onClick={() => again((n) => n + 1)}>
              {t('app.retry')}
            </Button>
          </EmptyState>
        ) : (
          <EmptyState
            page
            icon={FileQuestion}
            title={t('office.notOpened')}
            hint={t(`office.${shown.is}`)}
          >
            {fresh}
          </EmptyState>
        )}
      </div>
    </div>
  );
}

function OpenItem<Content>({
  of,
  saver,
  editor: Editor,
  tools: Tools,
  hasLine,
  onAddress,
  onClosed,
  onReload,
}: {
  of: ItemApp<Content>;
  saver: Saver<Content>;
  editor: ComponentType<EditorProps<Content>>;
  tools: Props<Content>['tools'];
  hasLine: Props<Content>['hasLine'];
  /** The item has an ID now. `before` is the last part of the address it had. */
  onAddress: (id: string, before: string) => void;
  onClosed: () => void;
  onReload: () => void;
}) {
  const { t } = useI18n();
  const reason = useWhy();
  const { history } = useRouter();
  const client = useQueryClient();
  const { app, kind } = of;
  const { id, draft, saved, saving, failure } = useSyncExternalStore(
    saver.watch,
    saver.get
  );
  const [initial] = useState(() => draft.content);
  const isUnsaved = saver.isUnsaved() || saver.isWorking();
  const refresh = () => client.invalidateQueries({ queryKey: itemsKey(kind) });
  const address = useRef(onAddress);
  address.current = onAddress;
  const first = useRef(id);
  useEffect(() => {
    if (!id || id === first.current) return;
    const before = first.current ?? NEW;
    first.current = id;
    address.current(id, before);
  }, [id]);
  // Each save changes the list: the title, the first line or the order.
  useEffect(() => {
    if (id) void refresh();
  }, [id, saved]);
  const onDraft = useCallback(
    (content: Content) => saver.edit({ content }),
    [saver]
  );
  const onWork = useCallback(
    (work: Promise<unknown>) => saver.waitFor(work),
    [saver]
  );

  async function remove() {
    // What was typed last goes into the trash as well, so "Undo" brings back all of it.
    if (!(await saver.flush()))
      return void toast.error(reason(saver.get().failure), {
        description: t('office.stay'),
      });
    const gone = saver.get().id;
    if (!gone) return onClosed();
    let along = 0;
    try {
      along = await removeItem(kind, gone);
    } catch (error) {
      if (!(await isGone(error, kind, gone)))
        return void toast.error(reason(error));
    }
    onClosed();
    void refresh();
    const said =
      along > 0
        ? t('office.deletedWith', { count: along })
        : t('office.deleted');
    toast(said, {
      action: {
        label: t('app.undo'),
        onClick: () =>
          void bringItemBack(kind, gone).then(
            () => {
              void refresh();
              history.push(`/${app}/${gone}`);
            },
            (error: unknown) => toast.error(reason(error))
          ),
      },
      description: t(kind === 'vision' ? 'vision.inTrash' : 'office.inTrash'),
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        className={`flex min-h-12 shrink-0 items-center gap-2 px-4 ${hasLine ? 'border-b py-1.5' : 'pt-2'}`}
      >
        <input
          data-saves-itself
          aria-label={t('office.title')}
          placeholder={t('office.untitled')}
          maxLength={of.longestTitle}
          value={draft.title}
          onChange={(event) => saver.edit({ title: event.target.value })}
          className="min-w-0 flex-1 truncate bg-transparent font-semibold text-lg outline-none placeholder:text-muted-foreground"
        />
        <span role="status" className="shrink-0 text-muted-foreground text-xs">
          {failure
            ? ''
            : isUnsaved || saving
              ? t('office.saving')
              : id
                ? t('office.saved')
                : ''}
        </span>
        {Tools && <Tools draft={draft} />}
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('app.delete')}
          title={t('app.delete')}
          onClick={() => void remove()}
        >
          <Trash2 aria-hidden="true" className="size-4" />
        </Button>
      </header>
      {failure && (
        <div
          role="alert"
          className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/50 p-3 text-sm"
        >
          <p className="mr-auto">
            <strong>{t('office.notSaved')}</strong> {reason(failure)}
          </p>
          {failure.field === 'id' || failure.why === 'changed' ? (
            <Button size="sm" onClick={() => void saver.saveAsNew()}>
              {t('office.asNew')}
            </Button>
          ) : (
            <Button size="sm" onClick={() => void saver.flush()}>
              {t('app.retry')}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onReload}>
            {t('office.discard')}
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <Suspense fallback={<Loading className="p-6" />}>
          <Editor initial={initial} onDraft={onDraft} onWork={onWork} />
        </Suspense>
      </div>
    </div>
  );
}
