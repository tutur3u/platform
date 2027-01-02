import { useQueryClient } from '@tanstack/react-query';
import type {
  AiModelsAnswer,
  AiModelsState,
  ProviderKeys,
  SavedKey,
} from '../../../../../src/shared/ai-models';
import { useI18n } from '../../i18n';
import type { KeyActions, KeyResult } from './key-actions';
import { KeyList } from './key-list';
import { models, modelsQuery, readModelsAgain, wordsFor } from './models-calls';

/** The keys of one service that Lumen keeps. */
export function ServiceKeys({
  service,
  state,
}: {
  service: ProviderKeys;
  state: AiModelsState;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { provider, label, keys, active, refused } = service;

  /**
   * What is known from the answer that saved the key. It shows at once, and
   * stays if the list can't be read again after it.
   */
  const show = (key: SavedKey, isUsed: boolean) =>
    client.setQueryData<AiModelsState>(modelsQuery.queryKey, (old) =>
      old?.providers
        ? {
            ...old,
            providers: old.providers.map((one) =>
              one.provider === provider &&
              !one.keys.some(({ id }) => id === key.id)
                ? {
                    ...one,
                    keys: [...one.keys, key],
                    active: isUsed ? key.id : one.active,
                  }
                : one
            ),
          }
        : old
    );
  async function tell<Value>(
    work: Promise<AiModelsAnswer<Value>>,
    done: (value: Value) => KeyResult = () => ({ isDone: true })
  ): Promise<KeyResult> {
    const answer = await work;
    const result: KeyResult =
      'code' in answer
        ? { isDone: false, words: wordsFor(answer.code) }
        : done(answer.value);
    await readModelsAgain(client);
    return result;
  }
  const saved = (id: string, name: string): SavedKey => ({
    ...{ id, label: name, state: 'saved' },
  });
  const actions: KeyActions = {
    add: (name) =>
      tell(models.addKey(provider, name), ({ id }) => {
        // Lumen uses a new key at once only if there was none in use.
        show(saved(id, name), active === null);
        return { isDone: true };
      }),
    replace: (key, name) =>
      tell(
        models.replaceKey(provider, key.id, name),
        ({ id, isUsed, removed }) => {
          show(saved(id, name), isUsed && (active === key.id || !active));
          if (!isUsed) return { isDone: true, note: 'aiModels.savedNotUsed' };
          return removed
            ? { isDone: true }
            : { isDone: true, note: 'aiModels.keyLeft' };
        }
      ),
    use: (key) => tell(models.useKey(provider, key.id)),
    rename: (key, name) => tell(models.renameKey(provider, key.id, name)),
    remove: (key) =>
      tell(models.removeKey(provider, key.id), ({ removed }) =>
        removed ? { isDone: true } : { isDone: true, note: 'aiModels.keyLeft' }
      ),
    async check(key) {
      const answer = await models.checkKey(provider, key.id);
      return 'code' in answer
        ? { isDone: false, words: wordsFor(answer.code) }
        : { isDone: true, answer: answer.value };
    },
  };
  const canChange = state.keys !== 'never';
  // The service is known to have no model, whatever its key is.
  const needsSetup =
    keys.length > 0 &&
    state.more.some((one) => one.provider === provider && one.need === 'setup');
  return (
    <KeyList
      actions={actions}
      service={{
        ...{ label, keys, active, refused },
        ...(needsSetup && { words: t('chat.app.needSetup', { who: label }) }),
        isWaiting: state.waiting === true,
        canAdd: state.keys === 'keychain',
        ...{ canChange, canRemove: canChange },
        ...{ canNameFirst: false, keepsName: false },
      }}
    />
  );
}
