import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import type {
  ModelName,
  ModelPlace,
  ReadyModel,
} from '../../../../../src/shared/ai-models';
import { useI18n } from '../../i18n';
import { wordOf } from './models-calls';

const PLACES: readonly ModelPlace[] = ['device', 'unsure', 'network', 'cloud'];
/** Stands for no choice. No service has a name like it. */
const NONE = 'automatic';

type Group = { place: ModelPlace; who: string; models: ReadyModel[] };
/** The nearest first, and each service by itself, as it gets the text. */
export const groupsOf = (all: readonly ReadyModel[]): Group[] =>
  PLACES.flatMap((place) => {
    const here = all.filter((one) => one.place === place);
    return [...new Set(here.map(({ provider }) => provider))].map(
      (provider) => {
        const own = here.filter((one) => one.provider === provider);
        return { place, who: own[0]?.label ?? provider, models: own };
      }
    );
  });

/** One of the models that are ready, or none of its own. */
export function ModelSelect({
  labelId,
  models,
  chosen,
  none,
  isBusy,
  choose,
}: {
  labelId: string;
  models: readonly ReadyModel[];
  chosen: ModelName | null;
  /** The words for no choice. */
  none: string;
  isBusy: boolean;
  choose: (chosen: ModelName | null) => void;
}) {
  const { t } = useI18n();
  const isThere =
    chosen === null || models.some((one) => wordOf(one) === wordOf(chosen));
  return (
    <Select
      value={chosen ? wordOf(chosen) : NONE}
      disabled={isBusy}
      onValueChange={(word) => {
        const found = models.find((one) => wordOf(one) === word);
        if (found) choose({ provider: found.provider, model: found.model });
        else if (word === NONE) choose(null);
      }}
    >
      <SelectTrigger aria-labelledby={labelId} className="w-64 max-w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{none}</SelectItem>
        {chosen && !isThere && (
          <SelectItem value={wordOf(chosen)} disabled>
            {t('localModels.gone', { model: chosen.model })}
          </SelectItem>
        )}
        {groupsOf(models).map(({ place, who, models: own }) => (
          <SelectGroup key={`${place}/${who}`}>
            <SelectLabel>
              {who} · {t(`aiModels.at.${place}`)}
            </SelectLabel>
            {own.map((one) => (
              <SelectItem key={wordOf(one)} value={wordOf(one)}>
                {one.name ?? one.model}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}
