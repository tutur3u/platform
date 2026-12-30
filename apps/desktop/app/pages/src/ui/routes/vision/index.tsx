import { useQuery } from '@tanstack/react-query';
import { FileQuestion, Goal, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect } from 'react';
import { emptyBoard } from '../../../../../src/shared/vision/board';
import type { ColumnProps } from '../../app/pages';
import { usePlace } from '../../app/place';
import { EmptyState } from '../../components/empty-state';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { GoLink } from '../../office/go-link';
import { ItemColumn } from '../../office/item-column';
import { ItemPage } from '../../office/item-page';
import { onChange } from '../../this-mac';
import { ItemSide } from '../sheets/item-side';
import { BOARDS, stateQuery } from './calls';
import { BoardEditor } from './editor';
import { Trash } from './trash';
import { Trouble } from './trouble';

const TRASH = 'trash';

const ToTrash = () => {
  const { t } = useI18n();
  return (
    <Button asChild variant="outline">
      <GoLink to={`/vision/${TRASH}`}>
        <Trash2 aria-hidden="true" />
        {t('vision.trash')}
      </GoLink>
    </Button>
  );
};

/** The boards, once the app knows that they can be opened. */
function Boards() {
  const { t } = useI18n();
  const [, place] = usePlace();
  const { data: state, isError, refetch } = useQuery(stateQuery);
  // After an unlock, when the first question got no answer.
  useEffect(
    () =>
      onChange(() => {
        if (state?.is !== 'ready') void refetch();
      }),
    [state, refetch]
  );
  if (isError)
    return (
      <div className="mx-auto w-full max-w-lg p-6">
        <EmptyState
          page
          icon={FileQuestion}
          title={t('office.notOpened')}
          hint={t('office.why.failed')}
        >
          <Button onClick={() => void refetch()}>{t('app.retry')}</Button>
        </EmptyState>
      </div>
    );
  if (!state) return <Loading className="p-6" />;
  if (state.is !== 'ready')
    return <Trouble state={state} onAgain={() => void refetch()} />;
  if (place === TRASH) return <Trash />;
  return (
    <ItemPage
      of={BOARDS}
      icon={Goal}
      editor={BoardEditor}
      blank={emptyBoard}
      hasLine
      beside={<ToTrash />}
    />
  );
}

export const VisionColumn = (props: ColumnProps) => (
  <ItemColumn of={BOARDS} icon={Goal} {...props} />
);
export const VisionView = () => (
  <ItemSide of={BOARDS}>
    <Boards />
  </ItemSide>
);
