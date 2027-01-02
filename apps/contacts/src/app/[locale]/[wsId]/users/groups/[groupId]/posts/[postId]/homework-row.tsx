'use client';

import { Trash2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import type { HandIn } from '@tuturuuu/users-core/lib/homework-hand-in';
import {
  HOMEWORK_DESCRIPTION_LIMIT,
  HOMEWORK_SCORE_LIMIT,
  HOMEWORK_TITLE_LIMIT,
} from '@tuturuuu/users-core/lib/post-homework';
import { useTranslations } from 'next-intl';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import { type PostText, PostTextEditor } from '../../post-text';
import { HandInFields } from './hand-in-fields';

export type Row = {
  id: string;
  title: string;
  description: PostText;
  handIn: HandIn;
  max: string;
};

/** One question of the homework while it is being edited. */
export function HomeworkRow({
  disabled,
  kept,
  number,
  onBlocked,
  onChange,
  onRemove,
  row,
  wsId,
}: {
  disabled: boolean;
  /** Students have handed in work for it, so it cannot be removed. */
  kept: boolean;
  number: number;
  onBlocked: (blocked: boolean) => void;
  onChange: (next: Partial<Row>) => void;
  onRemove: () => void;
  row: Row;
  wsId: string;
}) {
  const t = useTranslations('ws_post_details.homework');
  return (
    <div className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
      <div className="grid gap-1.5">
        <Label htmlFor={`homework-title-${row.id}`}>
          {t('item', { number })}
        </Label>
        <Input
          id={`homework-title-${row.id}`}
          maxLength={HOMEWORK_TITLE_LIMIT}
          onChange={(event) => onChange({ title: event.target.value })}
          pattern=".*\S.*"
          placeholder={t('item_placeholder')}
          required
          value={row.title}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`homework-max-${row.id}`}>{t('max_score')}</Label>
        <Input
          id={`homework-max-${row.id}`}
          max={HOMEWORK_SCORE_LIMIT}
          min={0.25}
          onChange={(event) => onChange({ max: event.target.value })}
          placeholder={t('not_marked')}
          step="any"
          type="number"
          value={row.max}
        />
      </div>
      <Button
        aria-label={t('remove', { number })}
        disabled={kept}
        onClick={onRemove}
        size="icon"
        type="button"
        variant="ghost"
      >
        <Trash2 className="h-4 w-4" />
      </Button>
      <div className="grid gap-3 sm:col-span-3">
        <PostTextEditor
          compact
          disabled={disabled}
          label={t('description', { number })}
          limit={HOMEWORK_DESCRIPTION_LIMIT}
          onBlocked={onBlocked}
          onChange={(description) => onChange({ description })}
          value={row.description}
          wsId={wsId}
        />
        {CONTACTS_EDUCATION_EXTRAS && (
          <HandInFields
            disabled={disabled}
            number={number}
            onChange={(handIn) => onChange({ handIn })}
            value={row.handIn}
          />
        )}
      </div>
    </div>
  );
}
