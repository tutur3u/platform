import { Check, KeyRound } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useRef, useState } from 'react';
import {
  freeName,
  type KeyAnswer,
  type SavedKey,
  shownNames,
} from '../../../../../src/shared/ai-models';
import { DropdownMenuItem } from '../../components/single-line-menu';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n';
import type { KeyActions, KeyResult, KeyService } from './key-actions';
import { KeyRow, MoreMenu } from './key-row';
import { NameForm } from './name-form';

/** One service with its keys. Only their names are here, and never a key. */
export function KeyList({
  service,
  actions,
}: {
  service: KeyService;
  actions: KeyActions;
}) {
  const { t } = useI18n();
  const [doing, setDoing] = useState<'check' | 'change' | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  /** A step that isn't done for sure. Another check tells nothing about it. */
  const [note, setNote] = useState<MessageKey | null>(null);
  const [said, setSaid] = useState<{
    name: string;
    answer: KeyAnswer;
    /** It was saved by what was just done, so that is said as well. */
    isNew: boolean;
    key?: SavedKey;
  } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  /** The menu that closes now has opened the field for a name. */
  const opensField = useRef(false);

  const { label, keys, active, canAdd, canChange } = service;
  const numbered = (n: number) => t('aiModels.keyNumber', { n });
  const names = shownNames(keys, numbered);
  const nameOf = (key: SavedKey) => names[keys.indexOf(key)] ?? key.label;
  const next = () => freeName(names, numbered);
  const used = keys.find((key) => key.id === active) ?? keys[0];
  const isBusy = doing !== null || service.isWaiting === true;

  async function run(
    what: 'check' | 'change',
    name: string,
    work: () => Promise<KeyResult>,
    key?: SavedKey
  ) {
    if (isBusy) return false;
    setDoing(what);
    setProblem(null);
    setSaid(null);
    if (what === 'change') setNote(null);
    try {
      const result = await work();
      if (!result.isDone) {
        setProblem(result.words);
        return false;
      }
      if (result.note) setNote(result.note);
      if (result.answer)
        setSaid({
          ...{ name, answer: result.answer, isNew: what === 'change' },
          key: result.key ?? key,
        });
      return true;
    } finally {
      setDoing(null);
    }
  }
  const check = (key: SavedKey) =>
    void run('check', nameOf(key), () => actions.check(key), key);
  const add = () => {
    const name = next();
    void run('change', name, () => actions.add(name));
  };
  const replace = (key: SavedKey) => {
    const name = service.keepsName ? nameOf(key) : next();
    void run('change', name, () => actions.replace(key, name), key);
  };
  const change = (key: SavedKey, work: () => Promise<KeyResult>) =>
    run('change', nameOf(key), work);

  const fault: MessageKey | null =
    service.fault ??
    (used && used.state !== 'saved'
      ? `aiModels.key.${used.state}`
      : used && used.id === active && service.refused
        ? 'aiModels.key.refused'
        : used && active === null && canChange
          ? 'aiModels.noneUsed'
          : null);
  const isBad = said !== null && said.answer !== 'accepted';
  const words = () => {
    if (doing === 'check')
      return t('aiModels.asking', { service: label });
    const wrong = problem ?? fault;
    // What is wrong with the key in use doesn't hide that the old one may remain.
    const all = [
      wrong && t(wrong),
      said?.isNew && t('aiModels.isSaved', { name: said.name }),
      said &&
        t(`aiModels.answer.${said.answer}`, { name: said.name, service: label }),
      note && t(note),
    ].filter(Boolean);
    if (all.length) return all.join(' ');
    if (service.words) return service.words;
    if (!used) return t('aiModels.noKey');
    return keys.length > 1
      ? t('aiModels.keysSaved', { n: keys.length })
      : t('aiModels.keySaved');
  };
  const again = said?.key;
  const mayHelp =
    said !== null &&
    ['limited', 'no_connection', 'no_answer', 'service_down'].includes(
      said.answer
    );

  const stateOf = (key: SavedKey): MessageKey | null =>
    key.state !== 'saved'
      ? `aiModels.keyShort.${key.state}`
      : key.id === active
        ? service.refused
          ? 'aiModels.keyShort.refused'
          : 'aiModels.inUse'
        : null;
  const item = (words: MessageKey, act: () => void, isLast = false) => (
    <DropdownMenuItem
      onSelect={act}
      {...(isLast && { variant: 'destructive' as const })}
    >
      {t(words)}
    </DropdownMenuItem>
  );
  return (
    <KeyRow
      name={label}
      status={words()}
      isProblem={
        doing !== 'check' && ((problem ?? fault ?? note) !== null || isBad)
      }
      isBusy={isBusy}
      isMore={keys.length > 0}
      {...(canAdd && { add })}
      {...(again && mayHelp && { again: () => check(again) })}
    >
      {keys.length > 0 && (
        <ul
          aria-label={t('aiModels.keysOf', { service: label })}
          className="mt-2 divide-y divide-border rounded-lg border border-border"
        >
          {keys.map((key) => {
            const state = stateOf(key);
            const isUsed = state === 'aiModels.inUse';
            const name = nameOf(key);
            return (
              <li key={key.id} data-saved-key="" className="px-3 py-1.5">
                <div className="flex min-h-9 flex-wrap items-center gap-x-2">
                  <KeyRound
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="wrap-anywhere min-w-0 flex-1 text-sm">
                    {name}
                  </span>
                  {state && (
                    <span
                      className={`flex items-center gap-1 text-xs ${isUsed ? 'text-muted-foreground' : 'text-destructive'}`}
                    >
                      {isUsed && <Check aria-hidden="true" className="size-3.5" />}
                      {t(state)}
                    </span>
                  )}
                  {canChange && key.id !== active && key.state === 'saved' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      aria-label={t('aiModels.useNamed', { name })}
                      onClick={() => void change(key, () => actions.use(key))}
                    >
                      {t('aiModels.useShort')}
                    </Button>
                  )}
                  {service.canRemove && (
                    <MoreMenu
                      label={t('aiModels.moreFor', { name, service: label })}
                      isBusy={isBusy}
                      onCloseAutoFocus={(event) => {
                        if (opensField.current) event.preventDefault();
                        opensField.current = false;
                      }}
                    >
                      {canChange &&
                        key.state === 'saved' &&
                        item('aiModels.check', () => check(key))}
                      {canChange &&
                        (key.id !== 'default' || service.canNameFirst) &&
                        item('aiModels.rename', () => {
                          opensField.current = true;
                          setNaming(key.id);
                        })}
                      {canAdd &&
                        key.state === 'saved' &&
                        item('aiModels.replace', () => replace(key))}
                      {item(
                        'aiModels.remove',
                        () => void change(key, () => actions.remove(key)),
                        true
                      )}
                    </MoreMenu>
                  )}
                </div>
                {naming === key.id && (
                  <NameForm
                    key={key.id}
                    label={t('aiModels.keyName')}
                    most={40}
                    first={name}
                    save={t('aiModels.saveName')}
                    isBusy={isBusy}
                    onCancel={() => setNaming(null)}
                    onSave={(wanted) =>
                      void change(key, () => actions.rename(key, wanted)).then(
                        (isDone) => isDone && setNaming(null)
                      )
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </KeyRow>
  );
}
