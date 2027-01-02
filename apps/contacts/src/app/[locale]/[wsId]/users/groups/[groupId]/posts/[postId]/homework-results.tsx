'use client';

import type {
  UserGroupPostHomeworkItem,
  UserGroupPostHomeworkResults,
} from '@tuturuuu/internal-api/posts';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import type { HomeworkDetails } from '@tuturuuu/users-core/lib/post-format';
import { useTranslations } from 'next-intl';

interface Props {
  disabled: boolean;
  items: UserGroupPostHomeworkItem[];
  onChange: (results: UserGroupPostHomeworkResults) => void;
  results: UserGroupPostHomeworkResults;
  userId: string;
}

/**
 * The questions staff tick for a student. Work that was handed in gets its
 * marks when it is returned, unless staff had ticked the question already.
 */
export const itemsToTick = (
  items: UserGroupPostHomeworkItem[],
  saved: UserGroupPostHomeworkResults | null | undefined,
  handIn: HomeworkDetails['hand_in'],
  isHandedIn: boolean
) =>
  isHandedIn ? items.filter(({ id }) => !handIn?.[id] || saved?.[id]) : items;

/**
 * Results to save: every listed item gets an answer, so an unticked item is
 * recorded as not done rather than left unknown. Work that is handed in later
 * stays unknown until staff tick it.
 */
export function completeResults(
  items: UserGroupPostHomeworkItem[],
  results: UserGroupPostHomeworkResults,
  handIn: HomeworkDetails['hand_in'] = {}
): UserGroupPostHomeworkResults {
  return Object.fromEntries(
    items.flatMap((item) => {
      const result =
        results[item.id] ??
        (handIn[item.id] ? null : { completed: false, score: null });
      return result ? [[item.id, result]] : [];
    })
  );
}

/** One student's homework: done or not, and a mark where the item has one. */
export function HomeworkResultsFields({
  disabled,
  items,
  onChange,
  results,
  userId,
}: Props) {
  const t = useTranslations('ws_post_details.homework');
  const set = (
    id: string,
    next: Partial<UserGroupPostHomeworkResults[string]>
  ) => {
    const current = results[id] ?? { completed: false, score: null };
    onChange({ ...results, [id]: { ...current, ...next } });
  };

  return (
    <fieldset className="mb-3" disabled={disabled}>
      <legend className="mb-1 font-medium text-sm">{t('title')}</legend>
      <ul className="divide-y border-y text-sm">
        {items.map((item) => {
          const field = `homework-${userId}-${item.id}`;
          const result = results[item.id];
          return (
            <li className="flex min-h-11 items-center gap-3 py-1" key={item.id}>
              <Checkbox
                checked={result?.completed ?? false}
                disabled={disabled}
                id={field}
                onCheckedChange={(checked) =>
                  set(item.id, { completed: checked === true })
                }
              />
              <label className="min-w-0 flex-1 wrap-anywhere" htmlFor={field}>
                {item.title}
              </label>
              {item.max_score !== null && (
                <span className="flex shrink-0 items-center gap-1.5">
                  <Input
                    aria-label={t('score_for', { item: item.title })}
                    className="h-9 w-20 text-right"
                    max={item.max_score}
                    min={0}
                    onChange={(event) =>
                      set(item.id, {
                        score:
                          event.target.value === ''
                            ? null
                            : event.target.valueAsNumber,
                      })
                    }
                    step="any"
                    type="number"
                    value={result?.score ?? ''}
                  />
                  <span className="text-muted-foreground tabular-nums">
                    / {item.max_score}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
