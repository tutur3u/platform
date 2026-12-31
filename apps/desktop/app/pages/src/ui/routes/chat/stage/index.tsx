import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { LABS_HERE } from '../../../../../../src/shared/labs';
import { call, onChange } from '../../../this-mac';
import type { Pending } from '../use-answer';
import { stateOf } from './state';

const Stage = lazy(() => import('./stage'));
const IS_HERE = LABS_HERE.includes('stage');

/** Hidden with one click, for all chats until the app starts again or the switch is turned off. */
let isHidden = false;

export const stageQuery = {
  queryKey: ['mira-stage'],
  queryFn: async () => {
    const answer = await call('miraStage.on');
    // A locked app gives no answer, and what was known before stays.
    if (!answer.ok) throw new Error(answer.why);
    return answer.value === true;
  },
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
};

/** Mira's 3D figure, if somebody turned it on in Labs. Until then this loads nothing. */
export function MiraStage({
  pending,
  here = IS_HERE,
}: {
  pending: Pending | undefined;
  here?: boolean;
}) {
  const { data: isOn, refetch } = useQuery({
    ...stageQuery,
    enabled: here,
    networkMode: 'always',
  });
  const [, draw] = useState(0);
  useEffect(
    () => (here ? onChange(() => void refetch()) : undefined),
    [here, refetch]
  );
  useEffect(() => {
    if (isOn === false) isHidden = false;
  }, [isOn]);
  if (!here || !isOn || isHidden) return null;
  return (
    <Suspense fallback={null}>
      <Stage
        state={stateOf(pending)}
        onHide={() => {
          isHidden = true;
          draw((count) => count + 1);
        }}
      />
    </Suspense>
  );
}
