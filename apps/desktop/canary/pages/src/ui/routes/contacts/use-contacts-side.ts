import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import type { SideList } from '../../../../../src/shared/side/list';
import { focusSide, isInSide, stillShown, useSide } from '../../app/side';
import { useI18n } from '../../i18n';
import { isFree } from '../sheets/item-side';
import { contactsInSide, type InSide } from './side-list';

interface Of extends Omit<InSide, 'answers' | 'clears'> {
  typed: string;
  setTyped: (typed: string) => void;
  /** The rows or the fault belong to the words that are typed. */
  isAnswered: boolean;
  open: (id: string) => void;
  openNew: () => void;
  again: () => void;
}

/** Gives the people to the sidebar of the window, once Contacts has moved there. */
export function useContactsSide({
  typed,
  setTyped,
  rows,
  fault,
  selected,
  isAnswered,
  open,
  openNew,
  again,
}: Of) {
  const { t } = useI18n();
  const [isShared] = useState(() => isInSide('contacts'));
  const [clears, setClears] = useState(0);
  const before = useRef<SideList>(null);
  // While a search is on its way, the rows of the words before it stay.
  const list = useMemo(() => {
    if (!isShared) return null;
    if (!isAnswered && before.current)
      return stillShown(before.current, selected);
    before.current = contactsInSide(
      { rows, fault, answers: typed, clears, selected },
      t
    );
    return before.current;
  }, [isShared, rows, fault, isAnswered, typed, clears, selected, t]);

  function create() {
    setTyped('');
    setClears((count) => count + 1);
    openNew();
  }
  useSide(list, (event) => {
    if (event.is === 'search') setTyped(event.text);
    else if (event.is === 'open') open(event.id);
    else if (event.is === 'do') {
      if (event.action === 'new') create();
      else if (event.action === 'again') again();
    }
  });

  const onKeyDown = (event: KeyboardEvent) => {
    if (!isShared || !isFree(event)) return;
    if (event.key === 'n') {
      event.preventDefault();
      create();
    } else if (event.key === 'f') {
      event.preventDefault();
      focusSide('search');
    }
  };
  return { isShared, onKeyDown };
}
