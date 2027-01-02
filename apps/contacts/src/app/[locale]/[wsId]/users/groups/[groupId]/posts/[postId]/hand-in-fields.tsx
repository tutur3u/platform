'use client';

import { ChevronDown, Plus, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  HAND_IN_FILE_KINDS,
  HAND_IN_LIMITS,
  type HandIn,
  type HandInFileKind,
} from '@tuturuuu/users-core/lib/homework-hand-in';
import { FILE_TYPE_NAMES } from '@tuturuuu/users-ui/components/hand-in-summary';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

const START: Required<HandIn> = {
  image: { min: 1, max: 3 },
  video: { min: 1, max: 1, minutes: HAND_IN_LIMITS.video.minutes },
  audio: { min: 1, max: 1 },
  pdf: { min: 1, max: 1 },
  text: { required: true },
};
const KINDS = [...HAND_IN_FILE_KINDS, 'text'] as const;

/** A field that is being retyped is empty for a moment. */
const shown = (value: number) => (Number.isNaN(value) ? '' : value);

/** What families hand in for one question: nothing, or any mix of kinds. */
export function HandInFields({
  disabled,
  number,
  onChange,
  value,
}: {
  disabled: boolean;
  number: number;
  onChange: (value: HandIn) => void;
  value: HandIn;
}) {
  const t = useTranslations('homework_hand_in');
  const set = <K extends keyof HandIn>(kind: K, next: HandIn[K]) =>
    onChange({ ...value, [kind]: next });
  return (
    <fieldset className="grid gap-3" disabled={disabled}>
      <legend className="mb-1.5 font-medium text-sm">
        {t('legend', { number })}
      </legend>
      {HAND_IN_FILE_KINDS.map((kind) =>
        value[kind] ? (
          <FileRow
            key={kind}
            kind={kind}
            onChange={(next) => set(kind, next as HandIn[typeof kind])}
            onRemove={() => set(kind, undefined)}
            value={value[kind]}
          />
        ) : null
      )}
      {value.text && (
        <TextRow
          onChange={(required) => set('text', { required })}
          onRemove={() => set('text', undefined)}
          required={value.text.required}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {KINDS.filter((kind) => !value[kind]).map((kind) => (
          <Button
            key={kind}
            onClick={() => set(kind, START[kind])}
            size="sm"
            type="button"
            variant="outline"
          >
            <Plus className="h-4 w-4" />
            {t(`kind.${kind}`)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

type FileRule = {
  min: number;
  max: number;
  types?: string[];
  minutes?: number;
};

function FileRow({
  kind,
  onChange,
  onRemove,
  value,
}: {
  kind: HandInFileKind;
  onChange: (value: FileRule) => void;
  onRemove: () => void;
  value: FileRule;
}) {
  const t = useTranslations('homework_hand_in');
  const id = useId();
  const limit = HAND_IN_LIMITS[kind];
  const name = t(`kind.${kind}`);
  const all: readonly string[] = limit.types;
  const allowed = value.types ?? all;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-20 font-medium">{name}</span>
        <Label htmlFor={`${id}-min`}>{t('from')}</Label>
        <Input
          aria-label={t('min_of', { kind: name })}
          className="w-20"
          id={`${id}-min`}
          max={limit.files}
          min={0}
          onChange={(event) =>
            onChange({ ...value, min: event.target.valueAsNumber })
          }
          required
          step={1}
          type="number"
          value={shown(value.min)}
        />
        <Label htmlFor={`${id}-max`}>{t('to')}</Label>
        <Input
          aria-label={t('max_of', { kind: name })}
          className="w-20"
          id={`${id}-max`}
          max={limit.files}
          min={Math.max(1, value.min || 0)}
          onChange={(event) =>
            onChange({ ...value, max: event.target.valueAsNumber })
          }
          required
          step={1}
          type="number"
          value={shown(value.max)}
        />
        <Remove kind={name} onRemove={onRemove} />
      </div>
      {all.length > 1 && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button
              aria-label={t('advanced_of', { kind: name })}
              className="group"
              size="sm"
              type="button"
              variant="ghost"
            >
              {t('advanced')}
              <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-wrap items-center gap-4 px-3 py-2">
            {all.map((type) => {
              const on = allowed.includes(type);
              return (
                <div className="flex items-center gap-2" key={type}>
                  <Checkbox
                    id={`${id}-${type}`}
                    checked={on}
                    // One type always stays.
                    disabled={on && allowed.length === 1}
                    onCheckedChange={(checked) => {
                      const next = all.filter((other) =>
                        other === type
                          ? checked === true
                          : allowed.includes(other)
                      );
                      const { types: _types, ...rest } = value;
                      onChange(
                        next.length === all.length
                          ? rest
                          : { ...rest, types: next }
                      );
                    }}
                  />
                  <Label htmlFor={`${id}-${type}`}>
                    {FILE_TYPE_NAMES[type]}
                  </Label>
                </div>
              );
            })}
            {value.minutes !== undefined && 'minutes' in limit && (
              <span className="flex items-center gap-2">
                <Label htmlFor={`${id}-minutes`}>{t('minutes_label')}</Label>
                <Input
                  className="w-20"
                  id={`${id}-minutes`}
                  max={limit.minutes}
                  min={1}
                  onChange={(event) =>
                    onChange({ ...value, minutes: event.target.valueAsNumber })
                  }
                  required
                  step={1}
                  type="number"
                  value={shown(value.minutes)}
                />
              </span>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

function TextRow({
  onChange,
  onRemove,
  required,
}: {
  onChange: (required: boolean) => void;
  onRemove: () => void;
  required: boolean;
}) {
  const t = useTranslations('homework_hand_in');
  const id = useId();
  const name = t('kind.text');
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-20 font-medium">{name}</span>
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={required}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
        <Label htmlFor={id}>{t('required')}</Label>
      </div>
      <Remove kind={name} onRemove={onRemove} />
    </div>
  );
}

function Remove({ kind, onRemove }: { kind: string; onRemove: () => void }) {
  const t = useTranslations('homework_hand_in');
  return (
    <Button
      aria-label={t('remove', { kind })}
      onClick={onRemove}
      size="icon"
      type="button"
      variant="ghost"
    >
      <X className="h-4 w-4" />
    </Button>
  );
}
