import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { SideList } from '../../../../../src/shared/side/list';
import { hasMoved } from '../../../../../src/shared/side/moved';
import { usePlace } from '../../app/place';
import { focusSide, hasSide, useSide } from '../../app/side';
import { useI18n } from '../../i18n';
import { type ItemApp, itemsKey, itemsQuery } from '../../office/calls';
import { oneAtATime } from '../../office/signal';
import { onChange } from '../../this-mac';
import { type InSide, itemsInSide } from './side-list';

type Of = Pick<ItemApp<never>, 'kind' | 'list'> & Pick<InSide, 'app'>;
interface Props {
  of: Of;
  /** The page of the app. */
  children: ReactNode;
}

const NEW = 'new';

/** Gives the items of an app to the sidebar of the window, once the app has moved there. */
export function ItemSide({ of, children }: Props) {
  const [isShared] = useState(() => hasSide() && hasMoved(of.app));
  return isShared ? <WithSide of={of}>{children}</WithSide> : children;
}

/** Whether only the Command key is held, and nobody has used the key yet. */
export const isFree = (event: KeyboardEvent) =>
  event.metaKey &&
  !event.shiftKey &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.defaultPrevented &&
  !event.nativeEvent.isComposing;

/**
 * What a page with its list in the sidebar does itself: "New" takes the
 * keyboard to the title, and Command-N and Command-F work in the page.
 */
export function useSidePage(
  app: string,
  open: string | undefined,
  clear: () => void
) {
  const { history } = useRouter();
  const page = useRef<HTMLDivElement>(null);
  /** "New" was chosen, so the keyboard goes to the title once it is there. */
  const isWanted = useRef(false);
  const toTitle = () =>
    requestAnimationFrame(() => {
      if (!isWanted.current) return;
      isWanted.current = false;
      page.current
        ?.querySelector<HTMLElement>('input[data-saves-itself]')
        ?.focus();
    });
  useEffect(() => {
    if (open === NEW) toTitle();
    else isWanted.current = false;
  }, [open]);
  function create() {
    clear();
    isWanted.current = true;
    // The address may not change, and then nothing else moves the keyboard.
    if (open === NEW) toTitle();
    history.push(`/${app}/${NEW}`);
  }

  const shortcuts = {
    ref: page,
    onKeyDown: (event: KeyboardEvent) => {
      if (!isFree(event)) return;
      if (event.key === 'n') {
        event.preventDefault();
        create();
      } else if (event.key === 'f') {
        event.preventDefault();
        focusSide('search');
      }
    },
  };
  return { create, shortcuts };
}

function WithSide({ of, children }: Props) {
  const { t } = useI18n();
  const { app, kind } = of;
  const client = useQueryClient();
  const { history } = useRouter();
  const [, open] = usePlace();
  const [typed, setTyped] = useState('');
  const [clears, setClears] = useState(0);
  const { data, isError, isPlaceholderData, refetch } = useQuery({
    ...itemsQuery(of, typed.trim()),
    placeholderData: keepPreviousData,
  });
  // After an unlock as well, when the first reading may have been cut off.
  useEffect(() => {
    const queryKey = itemsKey(kind);
    const joined = { cancelRefetch: false };
    return onChange(
      oneAtATime(async () => {
        // A reading that began before the signal may not know the change yet.
        if (client.isFetching({ queryKey }))
          await client.refetchQueries({ queryKey }, joined);
        await client.invalidateQueries({ queryKey }, joined);
      })
    );
  }, [client, kind]);

  const { create, shortcuts } = useSidePage(app, open, () => {
    setTyped('');
    setClears((count) => count + 1);
  });
  const selected = open === NEW ? undefined : open;
  const isAnswered = isError || (data !== undefined && !isPlaceholderData);
  const before = useRef<SideList>(null);
  // While a search is on its way, the rows of the words before it stay.
  const list = useMemo(() => {
    if (!isAnswered && before.current)
      return { ...before.current, selected, heard: undefined };
    before.current = itemsInSide(
      { app, rows: data, isFault: isError, answers: typed, clears, selected },
      t
    );
    return before.current;
  }, [app, data, isAnswered, isError, typed, clears, selected, t]);
  useSide(list, (event) => {
    if (event.is === 'search') setTyped(event.text);
    else if (event.is === 'open') {
      // The router asks the page first, which may still have to save.
      if (event.id !== open) history.push(`/${app}/${event.id}`);
    } else if (event.is === 'do')
      void (event.action === 'new' ? create() : refetch());
  });

  return (
    <div {...shortcuts} className="flex min-h-0 flex-1 flex-col">
      {children}
    </div>
  );
}
