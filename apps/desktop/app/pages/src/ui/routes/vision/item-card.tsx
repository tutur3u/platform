import { Goal, ImageOff } from '@tuturuuu/icons/lucide';
import type {
  GoalItem,
  Item,
  PhotoItem,
  TextItem,
} from '../../../../../src/shared/vision/board';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { LETTERS, paint } from './look';

/** What a screen reader says of an item, and what stands in for a photo. */
export function useItemName() {
  const { t, language } = useI18n();
  return (item: Item): string => {
    if (item.kind === 'photo')
      return item.alt.trim()
        ? `${t('vision.photo')}: ${item.alt.trim()}`
        : t('vision.photoNoText');
    if (item.kind === 'text')
      return item.text.trim()
        ? `${t('vision.text')}: ${item.text.trim()}`
        : t('vision.textEmpty');
    return [
      item.title.trim()
        ? `${t('vision.goal')}: ${item.title.trim()}`
        : t('vision.goalEmpty'),
      t('vision.reached', { percent: item.progress }),
      item.due && t('vision.due', { date: showDate(item.due, language) }),
      item.note.trim(),
    ]
      .filter(Boolean)
      .join('. ');
  };
}

function Photo({
  item,
  data,
}: {
  item: PhotoItem;
  data: string | null | undefined;
}) {
  const { t } = useI18n();
  if (data)
    return (
      <img
        src={data}
        alt=""
        draggable={false}
        className={`size-full ${item.fit === 'cover' ? 'object-cover' : 'object-contain'}`}
      />
    );
  if (data === undefined) return <div className="size-full bg-muted" />;
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted p-3 text-center text-muted-foreground">
      <ImageOff aria-hidden="true" className="size-8" />
      <span style={{ fontSize: 20 }}>{t('vision.missing')}</span>
    </div>
  );
}

const Words = ({ item }: { item: TextItem }) => {
  const { t } = useI18n();
  return (
    <p
      className="wrap-anywhere size-full overflow-hidden whitespace-pre-wrap p-4 font-semibold leading-tight"
      style={{ fontSize: LETTERS[item.size] }}
    >
      {item.text || (
        <span className="text-muted-foreground">{t('vision.wordsHint')}</span>
      )}
    </p>
  );
};

function GoalCard({ item }: { item: GoalItem }) {
  const { t, language } = useI18n();
  return (
    <div className="flex size-full flex-col gap-2 overflow-hidden p-5">
      <p className="flex items-start gap-3 font-semibold text-[28px] leading-tight">
        <Goal aria-hidden="true" className="mt-0.5 size-7 shrink-0" />
        <span className="wrap-anywhere min-w-0">
          {item.title || (
            <span className="text-muted-foreground">
              {t('vision.goalEmpty')}
            </span>
          )}
        </span>
      </p>
      {item.note && (
        <p className="wrap-anywhere min-h-0 shrink overflow-hidden whitespace-pre-wrap text-[20px] text-muted-foreground leading-snug">
          {item.note}
        </p>
      )}
      <div className="mt-auto shrink-0 space-y-2 pt-1">
        <p className="flex flex-wrap justify-between gap-x-4 text-[20px] tabular-nums">
          <span className="font-medium">
            {t('vision.reached', { percent: item.progress })}
          </span>
          {item.due && (
            <span className="text-muted-foreground">
              {t('vision.due', { date: showDate(item.due, language) })}
            </span>
          )}
        </p>
        <div
          aria-hidden="true"
          className="h-2.5 overflow-hidden rounded-full"
          style={{
            backgroundColor:
              'color-mix(in oklab, var(--foreground) 14%, transparent)',
          }}
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${item.progress}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/** What an item looks like. The board around it moves and names it. */
export function ItemCard({
  item,
  data,
}: {
  item: Item;
  data: string | null | undefined;
}) {
  const colours =
    item.kind === 'photo' ? { borderColor: 'transparent' } : paint(item.colour);
  return (
    <div
      className="size-full overflow-hidden rounded-2xl border text-card-foreground"
      style={colours}
    >
      {item.kind === 'photo' ? (
        <Photo item={item} data={data} />
      ) : item.kind === 'text' ? (
        <Words item={item} />
      ) : (
        <GoalCard item={item} />
      )}
    </div>
  );
}
