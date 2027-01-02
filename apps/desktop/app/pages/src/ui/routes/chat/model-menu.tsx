import { useQuery } from '@tanstack/react-query';
import {
  AudioLines,
  Check,
  ChevronDown,
  CircleHelp,
  Cloud,
  Download,
  FileType,
  ImageIcon,
  KeyRound,
  Laptop,
  Network,
  Video,
} from '@tuturuuu/icons/lucide';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tuturuuu/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Takes, takesQuery } from './calls';
import { isSame, makerOf, nameOf, PLACES, shortName } from './choose';
import type { Chat, Chosen, Model, Models } from './types';
import { VAL } from './val-models';

const ICONS = {
  device: Laptop,
  unsure: CircleHelp,
  network: Network,
  cloud: Cloud,
} as const;

const keyOf = ({ provider, model, place }: Chosen) =>
  `${place} ${provider} ${model}`;

/** One list for each place and service, in the order that keeps this Mac first. */
export const groupsOf = (models: readonly Model[]) =>
  PLACES.flatMap((place) => {
    const here = models.filter((item) => item.place === place);
    return [...new Set(here.map(({ provider }) => provider))].map(
      (provider) => ({
        place,
        provider,
        models: here.filter((item) => item.provider === provider),
      })
    );
  });

/** A short list needs no other one above it. */
const MANY = 8;
/** The last ones that answered in a chat, newest first. */
export const recentModels = (
  chats: readonly Pick<Chat, 'provider' | 'model' | 'updatedAt'>[],
  models: readonly Model[]
): Model[] => {
  if (models.length <= MANY) return [];
  const used = [...chats]
    .sort((one, other) => other.updatedAt - one.updatedAt)
    .flatMap(({ provider, model }) =>
      provider && model
        ? (models.find((item) => isSame(item, { provider, model })) ?? [])
        : []
    );
  return [...new Set(used)].slice(0, 3);
};

const TAKES = {
  picture: ImageIcon,
  pdf: FileType,
  audio: AudioLines,
  video: Video,
} as const;
/** What a model takes as it is. Nothing stands there when nobody knows. */
function TakesMarks({ takes }: { takes?: Takes | null }) {
  const { t } = useI18n();
  if (!takes?.length) return null;
  const names = takes.map((one) => t(`chat.app.takes.${one}`)).join(', ');
  return (
    <span className="chat-model-takes" role="img" aria-label={names} title={names}>
      {takes.map((one) => {
        const Mark = TAKES[one];
        return <Mark key={one} aria-hidden="true" />;
      })}
    </span>
  );
}

/** Which model answers and where it runs, and all the others to choose from. */
export function ModelMenu({
  models,
  recent = [],
  more = [],
  isLoading,
  model,
  gone,
  open,
  onOpen,
  onChoose,
}: {
  models: readonly Model[];
  /** Used lately. They stand above the others as well. */
  recent?: readonly Model[];
  /** Services that need something first. */
  more?: Models['more'];
  isLoading: boolean;
  model: Model | undefined;
  /** The name of the one that was used before and isn't there now. */
  gone?: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChoose: (model: Chosen) => void;
}) {
  const { t } = useI18n();
  const { history } = useRouter();
  const name = model ? shortName(model) : (gone ?? t('chat.app.choose'));
  const maker = model && makerOf(model);
  const place = model && t(`chat.app.${model.place}`);
  const Icon = model && ICONS[model.place];
  // Services answer one after another, and the list grows. The model in use stays marked.
  const [at, setAt] = useState('');
  const used = model && keyOf(model);
  useEffect(() => {
    if (open) setAt(used ?? '');
  }, [open, used, models.length]);
  const asked = models
    .filter(({ provider }) => provider !== VAL)
    .slice(0, 60)
    .map(({ provider, model }) => ({ provider, model }));
  const takes = useQuery({
    ...takesQuery(asked),
    enabled: open && !isLoading && asked.length > 0,
  });
  const takesOf = (item: Model) =>
    takes.data?.[asked.findIndex((one) => isSame(one, item))];
  const row = (item: Model, where: string, who: string, start = '') => {
    const on = Boolean(model && isSame(item, model));
    return (
      <CommandItem
        key={start + keyOf(item)}
        value={start + keyOf(item)}
        keywords={[nameOf(item), who, where]}
        aria-current={on || undefined}
        title={item.model}
        onSelect={() => {
          onChoose({
            provider: item.provider,
            model: item.model,
            place: item.place,
          });
          onOpen(false);
        }}
      >
        <span className="min-w-0 flex-1 truncate">{nameOf(item)}</span>
        {start && <span className="chat-model-who">{who}</span>}
        <TakesMarks takes={takesOf(item)} />
        {on && <Check aria-hidden="true" />}
      </CommandItem>
    );
  };
  const go = (to: string) => {
    onOpen(false);
    history.push(to);
  };
  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="chat-model"
          title={[model?.model ?? gone, place].filter(Boolean).join(' · ')}
          aria-label={
            place
              ? `${t('chat.app.models')}: ${[name, maker, place].filter(Boolean).join(', ')}`
              : name
          }
        >
          {Icon && <Icon aria-hidden="true" />}
          <b>{name}</b>
          {place && <span>{maker ?? place}</span>}
          <ChevronDown aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} className="w-80 max-w-[90vw] p-0">
        <Command value={at} onValueChange={setAt}>
          {models.length > 0 && (
            <CommandInput placeholder={t('chat.app.findModel')} />
          )}
          <CommandList className="chat-models p-1">
            {!models.length && (
              <p role="status" className="p-3 text-sm">
                {t(isLoading ? 'chat.app.modelsLoading' : 'chat.app.noModelYet')}
              </p>
            )}
            {models.length > 0 && (
              <CommandEmpty>{t('chat.app.noModelFound')}</CommandEmpty>
            )}
            {recent.length > 0 && (
              <CommandGroup heading={t('chat.app.modelsRecent')}>
                {recent.map((item) =>
                  row(item, t(`chat.app.${item.place}`), item.label, 'recent ')
                )}
              </CommandGroup>
            )}
            {groupsOf(models).map((group) => {
              const where = t(`chat.app.${group.place}`);
              const who = group.models[0]!.label;
              const PlaceIcon = ICONS[group.place];
              return (
                <CommandGroup
                  key={`${group.place} ${group.provider}`}
                  heading={
                    <span className="chat-models-of">
                      <PlaceIcon aria-hidden="true" />
                      {group.place === 'cloud'
                        ? `${who} · ${where}`
                        : `${where} · ${who}`}
                    </span>
                  }
                >
                  {group.models.map((item) => row(item, where, who))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
        <div className="chat-models-end">
          {more
            .filter(({ need }) => need !== 'key')
            .map(({ provider, label: who, need }) => (
              <p key={provider}>
                {t(need === 'setup' ? 'chat.app.needSetup' : 'chat.app.needWait', {
                  who,
                })}
              </p>
            ))}
          {models.some(({ place }) => place === 'cloud') && (
            <p>
              {t(model?.provider === VAL ? 'chat.app.valGets' : 'chat.app.cloudGets')}
            </p>
          )}
          <div>
            <button type="button" onClick={() => go('/settings/models')}>
              <Download aria-hidden="true" />
              {t('chat.app.getModel')}
            </button>
            <button type="button" onClick={() => go('/settings/api-keys')}>
              <KeyRound aria-hidden="true" />
              {t('chat.app.addKey')}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
