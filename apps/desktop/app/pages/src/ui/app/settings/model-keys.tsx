import {
  Check,
  Ellipsis,
  KeyRound,
  Pencil,
  Plus,
  Trash2,
} from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { type FormEvent, useId, useState } from 'react';
import type {
  AiModelsState,
  ProviderKeys,
  SavedKey,
} from '../../../../../src/shared/ai-models';
import { SettingsSection } from '../../components/settings-section';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import { type Changing, freeName, models } from './models-calls';

const KEPT = {
  keychain: 'aiModels.kept',
  file: 'aiModels.keptInFile',
  never: 'aiModels.keptNever',
  unclear: 'aiModels.keptUnclear',
} as const;

/** A name for a key. The key itself is typed in a window of the app. */
function NameForm({
  first,
  save,
  isBusy,
  onSave,
  onCancel,
}: {
  first: string;
  save: string;
  isBusy: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [name, setName] = useState(first);
  const text = name.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text && !isBusy) onSave(text);
  };
  return (
    <form onSubmit={submit} className="space-y-2 pt-2">
      <Label htmlFor={id}>{t('aiModels.keyName')}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          value={name}
          maxLength={40}
          autoComplete="off"
          autoFocus
          disabled={isBusy}
          className="max-w-56"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={isBusy || !text}>
          {save}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isBusy}
          onClick={onCancel}
        >
          {t('aiModels.cancel')}
        </Button>
      </div>
    </form>
  );
}

const nameOf = (key: SavedKey, first: string) => key.label || first;

function KeyRow({
  service,
  of: key,
  canChange,
  changing: { isBusy, change, setProblem },
}: {
  service: ProviderKeys;
  of: SavedKey;
  canChange: boolean;
  changing: Changing;
}) {
  const { t } = useI18n();
  const [isNaming, setIsNaming] = useState(false);
  const { provider, active, refused } = service;
  const name = nameOf(key, t('aiModels.firstKey'));
  const isUsed = key.id === active;
  const words =
    key.state !== 'saved'
      ? t(`aiModels.key.${key.state}`)
      : isUsed && refused && t('aiModels.key.refused');
  const remove = async () => {
    const done = await change(() => models.removeKey(provider, key.id));
    if (done && !done.value.removed) setProblem('aiModels.keyLeft');
  };
  return (
    <li className="space-y-0.5">
      <div className="flex min-h-9 items-center gap-2 text-sm">
        <KeyRound
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="wrap-anywhere min-w-0">{name}</span>
        {isUsed && <Badge variant="outline">{t('aiModels.inUse')}</Badge>}
        <span className="flex-1" />
        {canChange && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={isBusy}
                aria-label={t('aiModels.keyActions', {
                  name,
                  service: service.label,
                })}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!isUsed && key.state === 'saved' && (
                <DropdownMenuItem
                  onSelect={() =>
                    void change(() => models.useKey(provider, key.id))
                  }
                >
                  <Check aria-hidden="true" />
                  {t('aiModels.use')}
                </DropdownMenuItem>
              )}
              {key.id !== 'default' && (
                <DropdownMenuItem onSelect={() => setIsNaming(true)}>
                  <Pencil aria-hidden="true" />
                  {t('aiModels.rename')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => void remove()}
              >
                <Trash2 aria-hidden="true" />
                {t('aiModels.remove')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {words && <p className="text-muted-foreground text-sm">{words}</p>}
      {isNaming && (
        <NameForm
          first={key.label}
          save={t('aiModels.saveName')}
          isBusy={isBusy}
          onCancel={() => setIsNaming(false)}
          onSave={(label) =>
            void change(() => models.renameKey(provider, key.id, label)).then(
              (done) => done && setIsNaming(false)
            )
          }
        />
      )}
    </li>
  );
}

function Service({
  service,
  state,
  changing,
}: {
  service: ProviderKeys;
  state: AiModelsState;
  changing: Changing;
}) {
  const { t } = useI18n();
  const [isAdding, setIsAdding] = useState(false);
  const { provider, label, keys, active } = service;
  const canChange = state.keys !== 'never';
  const canAdd = state.keys === 'keychain';
  const { isBusy, change } = changing;
  // Keep every saved key visible, including refused or missing keys. Only
  // the engine can say a service has no ready model.
  const unavailable = state.more.find((item) => item.provider === provider);
  if (
    unavailable &&
    !keys.length &&
    !canAdd &&
    !isAdding &&
    !state.models.some((model) => model.provider === provider)
  ) {
    const reason = t(
      unavailable.need === 'key'
        ? 'chat.app.needKey'
        : unavailable.need === 'setup'
          ? 'chat.app.needSetup'
          : 'chat.app.needWait',
      { who: label }
    );
    return (
      <div className="px-4 py-2 md:px-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-disabled="true"
          aria-description={reason}
          title={reason}
          className="max-w-full cursor-help text-muted-foreground"
        >
          <span className="truncate">{label}</span>
          <Badge variant="outline">{t('aiModels.unavailable')}</Badge>
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-1 p-4 md:px-5">
      <div className="flex min-h-9 items-center justify-between gap-4">
        <h4 className="font-medium text-sm">{label}</h4>
        {canAdd && !isAdding && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            aria-label={t('aiModels.addFor', { service: label })}
            onClick={() => setIsAdding(true)}
          >
            <Plus aria-hidden="true" />
            {t('aiModels.add')}
          </Button>
        )}
      </div>
      {!keys.length && !isAdding && (
        <p className="text-muted-foreground text-sm">{t('aiModels.noKey')}</p>
      )}
      {keys.length > 0 && (
        <ul>
          {keys.map((key) => (
            <KeyRow
              key={key.id}
              service={service}
              of={key}
              canChange={canChange}
              changing={changing}
            />
          ))}
        </ul>
      )}
      {canChange && keys.length > 0 && active === null && (
        <p className="text-muted-foreground text-sm">
          {t('aiModels.noneUsed')}
        </p>
      )}
      {isAdding && (
        <NameForm
          first={freeName(service, (n) => t('aiModels.keyNumber', { n }))}
          save={t('aiModels.typeKey')}
          isBusy={isBusy}
          onCancel={() => setIsAdding(false)}
          onSave={(name) =>
            void change(() => models.addKey(provider, name)).then(
              (done) => done && setIsAdding(false)
            )
          }
        />
      )}
    </div>
  );
}

/** The keys of each service. Only their names are here, and never a key. */
export function ModelKeys({
  state,
  changing,
}: {
  state: AiModelsState;
  changing: Changing;
}) {
  const { t } = useI18n();
  const { problem } = changing;
  return (
    <SettingsSection
      id="models-keys"
      title={t('aiModels.keys')}
      description={t(KEPT[state.keys ?? 'unclear'])}
    >
      {state.providers?.map((service) => (
        <Service
          key={service.provider}
          service={service}
          state={state}
          changing={changing}
        />
      ))}
      {!state.providers && (
        <p className="p-4 text-sm md:px-5">{t('aiModels.key_slots_damaged')}</p>
      )}
      {problem && (
        <p role="alert" className="p-4 text-destructive text-sm md:px-5">
          {t(problem)}
        </p>
      )}
    </SettingsSection>
  );
}
