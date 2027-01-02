import { useQuery } from '@tanstack/react-query';
import {
  valAnswer,
  type ValKeyState,
} from '../../../../../src/shared/val/actions';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n';
import { errorFor, requestVal, type ValRequest, valState } from '../val-calls';
import type { KeyActions, KeyResult } from './key-actions';
import { KeyList } from './key-list';

/** RMIT Val in the list of keys, like every other service there. */
export function ValKey() {
  const { t } = useI18n();
  const { data, refetch } = useQuery({
    queryKey: ['settings-mac', 'val-key'],
    queryFn: () => valState<ValKeyState>('val.keyState'),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  if (!data) return null;
  const { round, on, saved, connected, active, keys, problem } = data;

  async function ask(name: ValRequest, more: object): Promise<KeyResult> {
    const reply = await requestVal(name, { round, ...more });
    const now = (await refetch()).data;
    const key = now?.keys.find(({ id }) => !keys.some((old) => old.id === id));
    if (name === 'val.list') {
      const answer = valAnswer(reply);
      if (answer) return { isDone: true, answer };
    }
    if (reply.kind === 'done')
      return {
        isDone: true,
        ...(reply.answer && { answer: reply.answer, key }),
      };
    return { isDone: false, words: errorFor(reply, name) };
  }
  const actions: KeyActions = {
    add: (label) => ask('val.enroll', { label }),
    replace: ({ id }) => ask('val.enroll', { replace: id }),
    use: ({ id }) => ask('val.use', { id }),
    rename: ({ id }, label) => ask('val.rename', { id, label }),
    remove: ({ id }) => ask('val.remove', { id }),
    check: ({ id }) => ask('val.list', { id }),
  };
  const words = (): MessageKey | null => {
    if (!saved) return 'val.who';
    if (!on) return 'val.isOff';
    return active && !connected ? 'val.needsCheck' : null;
  };
  const said = words();
  return (
    <KeyList
      actions={actions}
      service={{
        ...{ label: t('val.switch'), keys, active },
        ...(said && { words: t(said) }),
        fault: problem ? `val.${problem}` : null,
        canAdd: on && problem !== 'unavailable',
        ...{ canChange: on, canRemove: true },
        ...{ canNameFirst: true, keepsName: true },
      }}
    />
  );
}
