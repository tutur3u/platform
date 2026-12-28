import { useRouter } from '@tanstack/react-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { SideList } from '../../../../../src/shared/side/list';
import { hasMoved } from '../../../../../src/shared/side/moved';
import { usePlace } from '../../app/place';
import { hasSide, stillShown, useSide } from '../../app/side';
import { useI18n } from '../../i18n';
import type { ItemApp } from '../../office/calls';
import { useSidePage } from '../sheets/item-side';
import { docsInSide } from './side-list';
import type { DocText } from './text';
import type { Shown } from './tree';
import { useDocsPages } from './use-docs-pages';

/** After typing has paused, the number of hits is read out. */
const HEARD_MS = 400;

interface Props {
  of: ItemApp<DocText>;
  /** The page of the app. */
  children: ReactNode;
}

/** Gives the documents to the sidebar of the window, once Docs has moved there. */
export function DocsSide({ of, children }: Props) {
  const [isShared] = useState(() => hasSide() && hasMoved(of.app));
  return isShared ? <WithSide of={of}>{children}</WithSide> : children;
}

function WithSide({ of, children }: Props) {
  const { t } = useI18n();
  const { history } = useRouter();
  const [, open] = usePlace();
  const [typed, setTyped] = useState('');
  const [clears, setClears] = useState(0);
  const [heard, setHeard] = useState<string>();
  const pages = useDocsPages(of, typed, open);
  const { rows, isError, isAnswered } = pages;
  const clear = () => {
    setTyped('');
    setClears((count) => count + 1);
  };
  const { create, shortcuts } = useSidePage(of.app, open, clear);

  const isSearch = typed.trim() !== '';
  useEffect(() => {
    if (!isSearch || !isAnswered || !rows) return;
    const n = rows.length;
    const said = n
      ? t(n === 1 ? 'docs.hit' : 'docs.hits', { n })
      : t('office.noMatch');
    const timer = setTimeout(() => setHeard(said), HEARD_MS);
    return () => clearTimeout(timer);
  }, [isSearch, isAnswered, rows, t]);

  const before = useRef<SideList>(null);
  // While a search is on its way, the rows of the words before it stay.
  const list = useMemo(() => {
    if (!isAnswered && before.current) return stillShown(before.current, open);
    before.current = docsInSide(
      { rows, isFault: isError, answers: typed, clears, selected: open, heard },
      t
    );
    return before.current;
  }, [rows, isError, isAnswered, typed, clears, open, heard, t]);

  async function addInsideOf(parent: string) {
    const id = await pages.addPage(parent);
    if (!id) return;
    clear();
    history.push(`/${of.app}/${id}`);
  }
  async function toTop(row: Shown) {
    setHeard(undefined);
    if (!(await pages.moveUp(row))) return;
    const title = row.title.trim() || t('office.untitled');
    setHeard(t('docs.moved', { title }));
  }

  useSide(list, (event) => {
    if (event.is === 'search') {
      setTyped(event.text);
      setHeard(undefined);
    } else if (event.is === 'open') {
      // The router asks the page first, which may still have to save.
      if (event.id !== open) history.push(`/${of.app}/${event.id}`);
    } else if (event.is === 'fold') pages.setFold(event.id, event.isFolded);
    else if (event.is === 'do') {
      if (event.action === 'new') create();
      else if (event.action === 'again') void pages.refetch();
    } else if (event.is === 'menu') {
      const row = rows?.find(({ id }) => id === event.id);
      if (!row) return;
      // Each by its name: an action this page does not know does nothing.
      if (event.action === 'new-inside') void addInsideOf(row.id);
      else if (event.action === 'move-to-top' && row.parent !== null)
        void toTop(row);
    }
  });

  return (
    <div {...shortcuts} className="flex min-h-0 flex-1 flex-col">
      {children}
    </div>
  );
}
