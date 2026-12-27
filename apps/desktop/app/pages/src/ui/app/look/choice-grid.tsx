import { Check } from '@tuturuuu/icons/lucide';
import type { ReactNode } from 'react';
import { Choices } from './choices';
import './choice-grid.css';

/**
 * Pictures to choose one from, in rows that are full: give it as many as fit
 * `columns`. The chosen one has a thin line in the colour of the theme and a
 * check mark beside its name, the same everywhere.
 */
export function ChoiceGrid<Id extends string>({
  label,
  ids,
  chosen,
  columns,
  nameOf,
  picture,
  onChoose,
  beside,
}: {
  /** What is chosen here, for screen readers. */
  label: string;
  ids: readonly Id[];
  chosen: Id | null;
  /** Four become two, and six become three, where there is little room. */
  columns: 4 | 6;
  nameOf: (id: Id, isChosen: boolean) => string;
  picture: (id: Id, isChosen: boolean) => ReactNode;
  onChoose: (id: Id) => void;
  /** A menu of its own over a picture. */
  beside?: (id: Id, tabIndex: number | undefined) => ReactNode;
}) {
  return (
    <Choices
      {...{ label, ids, chosen, onChoose, beside }}
      className={`choice-grid choice-grid-${columns}`}
    >
      {(id, isChosen) => (
        <>
          <span className="choice-grid-picture">{picture(id, isChosen)}</span>
          <span className="choice-grid-name">
            <span>
              {isChosen && <Check aria-hidden="true" />}
              {nameOf(id, isChosen)}
            </span>
          </span>
        </>
      )}
    </Choices>
  );
}
