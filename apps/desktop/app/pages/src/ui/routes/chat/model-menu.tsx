import { useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  CircleHelp,
  Cloud,
  Laptop,
  Network,
} from '@tuturuuu/icons/lucide';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { ValChoices } from './val';
import { useI18n } from '../../i18n';
import { modelsQuery } from './calls';
import { makerOf, nameOf, PLACES, shortName } from './choose';
import type { Chosen, Model } from './types';

const ICONS = {
  device: Laptop,
  unsure: CircleHelp,
  network: Network,
  cloud: Cloud,
} as const;

/** Which model answers and where it runs, and the models to choose from. It says who gets the text before anything goes there. */
export function ModelMenu({
  model,
  gone,
  open,
  onOpen: setOpen,
  onChoose,
  onVal,
}: {
  model: Model | undefined;
  /** The name of the one that was used before and isn't there now. */
  gone?: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onVal?: (model: string, round: number) => void;
  onChoose: (model: Chosen) => void;
}) {
  const { t } = useI18n();
  const { data: list, refetch } = useQuery(modelsQuery);
  const name = model ? shortName(model) : (gone ?? t('chat.app.choose'));
  const maker = model && makerOf(model);
  const place = model && t(`chat.app.${model.place}`);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void refetch();
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="chat-model"
          title={model?.model ?? gone}
          aria-label={
            place
              ? `${t('chat.app.models')}: ${[name, maker, place].filter(Boolean).join(', ')}`
              : name
          }
        >
          <b>{name}</b>
          {maker && <i>{maker}</i>}
          {place && <span>{maker ? `· ${place}` : place}</span>}
          <ChevronDown aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-[min(28rem,70vh)] w-80 overflow-y-auto p-2"
      >
        {list && !list.models.length && (
          <p className="p-2 text-muted-foreground text-sm">
            {t('chat.app.noModels')}
          </p>
        )}
        {PLACES.map((place) => {
          const models =
            list?.models.filter((item) => item.place === place) ?? [];
          const PlaceIcon = ICONS[place];
          // Each service by itself, as each one is told apart by who gets the text.
          return [...new Set(models.map(({ provider }) => provider))].map(
            (provider) => {
              const own = models.filter((item) => item.provider === provider);
              const who = own[0]!.label;
              const id = `chat-models-${place}-${provider}`;
              return (
                <div
                  key={id}
                  role="group"
                  aria-labelledby={id}
                  className="py-1"
                >
                  <div className="flex items-start gap-2 px-2 py-1.5">
                    <PlaceIcon
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div id={id} className="font-bold text-sm">
                        {t(`chat.app.${place}`)} · {who}
                      </div>
                      <p className="text-muted-foreground text-xs">
                        {t(`chat.app.${place}Text`, { who })}
                      </p>
                    </div>
                  </div>
                  {own.map((item) => {
                    const on =
                      item.provider === model?.provider &&
                      item.model === model.model;
                    return (
                      <button
                        key={item.model}
                        type="button"
                        aria-pressed={on}
                        className="flex min-h-9 w-full items-center gap-2 rounded-[0.625rem] px-2 py-1.5 text-left text-sm hover:bg-accent aria-pressed:bg-accent"
                        onClick={() => {
                          onChoose({
                            provider: item.provider,
                            model: item.model,
                            place: item.place,
                          });
                          setOpen(false);
                        }}
                      >
                        <span
                          className="min-w-0 flex-1 truncate"
                          title={item.model}
                        >
                          {nameOf(item)}
                        </span>
                        {on && (
                          <Check
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            }
          );
        })}
        {onVal && <ValChoices choose={onVal} />}
        {list?.more.length ? (
          <ul className="grid gap-1 border-t px-2 pt-2 pb-1 text-muted-foreground text-xs">
            {list.more.map(({ provider, label: who, need }) => (
              <li key={provider}>
                {t(
                  need === 'key'
                    ? 'chat.app.needKey'
                    : need === 'setup'
                      ? 'chat.app.needSetup'
                      : 'chat.app.needWait',
                  { who }
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
