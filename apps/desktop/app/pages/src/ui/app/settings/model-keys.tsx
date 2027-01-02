import { Button } from '@tuturuuu/ui/button';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type {
  AiModelsState,
  ProviderKeys,
  SavedKey,
} from '../../../../../src/shared/ai-models';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '../../components/single-line-menu';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n';
import { KeyRow } from './key-row';
import { freeName, models, useChange, wordsFor } from './models-calls';
import { NameForm } from './name-form';

/** The services that answered since this page is open. */
const READY = ['settings-key-check'] as const;

/** One service with its keys. Only their names are here, and never a key. */
export function ServiceKeys({
  service,
  state,
}: {
  service: ProviderKeys;
  state: AiModelsState;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { isBusy, problem, setProblem, change } = useChange();
  const [isChecking, setIsChecking] = useState(false);
  /** The last key that was taken away may still be there. Stays until the next. */
  const [isLeft, setIsLeft] = useState(false);
  const [naming, setNaming] = useState<SavedKey | null>(null);
  const { data: ready = [] } = useQuery<string[]>({
    queryKey: READY,
    queryFn: () => [],
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const { provider, label, keys, active } = service;
  const mark = (isReady: boolean) =>
    client.setQueryData<string[]>(READY, (old = []) => [
      ...old.filter((one) => one !== provider),
      ...(isReady ? [provider] : []),
    ]);
  const used = keys.find((key) => key.id === active) ?? keys[0];
  const nameOf = (key: SavedKey) => key.label || t('aiModels.firstKey');
  const next = () => freeName(service, (n) => t('aiModels.keyNumber', { n }));

  /** Asks the service for its models, which only works with the key. */
  const check = async () => {
    setProblem(null);
    setIsChecking(true);
    try {
      const answer = await models.state();
      if ('code' in answer) {
        const words = wordsFor(answer.code);
        if (words) setProblem(words);
        return;
      }
      const isReady = answer.value.models.some(
        (model) => model.provider === provider
      );
      mark(isReady);
      if (!isReady) setProblem('aiModels.notConnected');
    } finally {
      setIsChecking(false);
    }
  };
  const save = async (work: Parameters<typeof change>[0]) => {
    mark(false);
    if (await change(work)) await check();
  };
  const add = () => void save(() => models.addKey(provider, next()));
  const replace = async (key: SavedKey) => {
    mark(false);
    const done = await change(() =>
      models.replaceKey(provider, key.id, next())
    );
    if (!done) return;
    setIsLeft(!done.value.removed);
    await check();
  };
  const remove = async (key: SavedKey) => {
    const done = await change(() => models.removeKey(provider, key.id));
    if (!done) return;
    mark(false);
    setIsLeft(!done.value.removed);
  };

  const canChange = state.keys !== 'never';
  const canAdd = state.keys === 'keychain';
  const fault: MessageKey | null =
    used && used.state !== 'saved'
      ? `aiModels.key.${used.state}`
      : used && used.id === active && service.refused
        ? 'aiModels.key.refused'
        : used && active === null && canChange
          ? 'aiModels.noneUsed'
          : null;
  const wrong = problem ?? fault;
  const isKeyBusy = isBusy || isChecking || state.waiting === true;
  const words = () => {
    if (isChecking) return t('aiModels.connecting');
    // What is wrong with the key in use doesn't hide that the old one may remain.
    if (wrong || isLeft)
      return [wrong && t(wrong), isLeft && t('aiModels.keyLeft')]
        .filter(Boolean)
        .join(' ');
    if (!used) return t('aiModels.noKey');
    // The service is known to have no model, whatever its key is.
    if (state.more.some((one) => one.provider === provider && one.need === 'setup'))
      return t('chat.app.needSetup', { who: label });
    const status = t(
      ready.includes(provider) ? 'aiModels.connected' : 'aiModels.keySaved'
    );
    return keys.length > 1 ? `${status} · ${nameOf(used)}` : status;
  };
  const item = (words: MessageKey, run: () => void, isLast = false) => (
    <DropdownMenuItem
      onSelect={run}
      {...(isLast && { variant: 'destructive' as const })}
    >
      {t(words)}
    </DropdownMenuItem>
  );
  const menu = used && canChange && (
    <>
      {used.state === 'saved' && item('aiModels.check', () => void check())}
      {canAdd && item('aiModels.replace', () => void replace(used))}
      {canAdd && item('aiModels.addAnother', add)}
      {keys.length > 1 ? (
        <>
          <DropdownMenuSeparator />
          {keys.map((key) => (
            <DropdownMenuSub key={key.id}>
              <DropdownMenuSubTrigger>
                {key.state === 'saved'
                  ? nameOf(key)
                  : `${nameOf(key)} · ${t(`aiModels.key.${key.state}`)}`}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {key.id !== active &&
                  key.state === 'saved' &&
                  item(
                    'aiModels.use',
                    () => void save(() => models.useKey(provider, key.id))
                  )}
                {key.id !== 'default' &&
                  item('aiModels.rename', () => setNaming(key))}
                {item('aiModels.remove', () => void remove(key), true)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
        </>
      ) : (
        item('aiModels.remove', () => void remove(used), true)
      )}
    </>
  );
  return (
    <KeyRow
      name={label}
      status={words()}
      isProblem={!isChecking && (wrong !== null || isLeft)}
      isBusy={isKeyBusy}
      {...(!used && canAdd && { add })}
      {...(used &&
        problem === 'aiModels.notConnected' && { again: () => void check() })}
      menu={menu}
    >
      {naming && (
        <NameForm
          key={naming.id}
          label={t('aiModels.keyName')}
          most={40}
          first={naming.label}
          save={t('aiModels.saveName')}
          isBusy={isBusy}
          onCancel={() => setNaming(null)}
          onSave={(name) =>
            void change(() => models.renameKey(provider, naming.id, name)).then(
              (done) => done && setNaming(null)
            )
          }
        />
      )}
    </KeyRow>
  );
}
