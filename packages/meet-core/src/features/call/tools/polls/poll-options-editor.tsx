'use client';

import { Plus, X } from '@tuturuuu/icons';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { ToolAction, ToolIconAction } from '../tool-ui';

export const MAX_CHOICES = 10;
const MIN_CHOICES = 2;

export type Choice = { key: number; label: string };

export const blankChoices = (): Choice[] => [
  { key: 0, label: '' },
  { key: 1, label: '' },
];

/**
 * Two to ten labelled choice inputs. Each row starts with the mark voters will
 * see: a circle for one choice, a square for several.
 */
export function PollOptionsEditor({
  choices,
  onChange,
  multiple,
}: {
  choices: Choice[];
  onChange: (choices: Choice[]) => void;
  multiple: boolean;
}) {
  const t = useTranslations('meet.call.polls');
  const nextKey = useRef(
    Math.max(MIN_CHOICES, ...choices.map(({ key }) => key + 1))
  );
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium">{t('choices')}</legend>
      {choices.map((choice, index) => (
        <div key={choice.key} className="flex items-center gap-2">
          <span
            aria-hidden
            className={cn(
              'size-4 shrink-0 border border-muted-foreground/40',
              // oxlint-disable-next-line shadcn/no-arbitrary-values -- pin-2c follow-up: design-preserving refactor
              multiple ? 'rounded-[4px]' : 'rounded-full'
            )}
          />
          <Input
            aria-label={t('option_label', { number: index + 1 })}
            maxLength={120}
            placeholder={t('placeholder_option', { number: index + 1 })}
            value={choice.label}
            onChange={(event) =>
              onChange(
                choices.map((entry) =>
                  entry.key === choice.key
                    ? { ...entry, label: event.target.value }
                    : entry
                )
              )
            }
          />
          {choices.length > MIN_CHOICES && (
            <ToolIconAction
              icon={X}
              label={t('remove_option', { number: index + 1 })}
              onClick={() =>
                onChange(choices.filter((entry) => entry.key !== choice.key))
              }
            />
          )}
        </div>
      ))}
      {choices.length < MAX_CHOICES && (
        <ToolAction
          icon={Plus}
          label={t('add_option')}
          variant="ghost"
          className="justify-self-start"
          onClick={() =>
            onChange([...choices, { key: nextKey.current++, label: '' }])
          }
        />
      )}
    </fieldset>
  );
}
