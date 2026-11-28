'use client';

import { Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import type { World, WorldObject } from '@tuturuuu/worlds';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  geometryFields,
  headings,
  validateObjectGeometry,
} from '@/lib/worlds/object-geometry';

export const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring';

const placeholderKeys = {
  x: 'placeholder_x',
  z: 'placeholder_z',
  width: 'placeholder_width',
  depth: 'placeholder_depth',
  elevation: 'placeholder_elevation',
} as const satisfies Record<(typeof geometryFields)[number], string>;

export function WorldObjectForm({
  object,
  bounds,
  disabled,
  saving,
  onEdit,
  onSave,
}: {
  object: WorldObject;
  bounds: World['bounds'];
  disabled: boolean;
  saving: boolean;
  onEdit: () => void;
  onSave: (object: WorldObject) => void;
}) {
  const t = useTranslations('worlds.editor');
  const [status, setStatus] = useState<
    'idle' | 'invalid_numbers' | 'outside_bounds'
  >('idle');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateObjectGeometry(
      new FormData(event.currentTarget),
      object,
      bounds
    );
    if (result.status !== 'valid') {
      setStatus(result.status);
      return;
    }

    onSave(result.object);
    setStatus('idle');
  }

  const invalid = status === 'invalid_numbers' || status === 'outside_bounds';

  return (
    <form
      className="space-y-4"
      onSubmit={handleSubmit}
      onChange={() => {
        setStatus('idle');
        onEdit();
      }}
      aria-busy={saving}
      noValidate
    >
      <fieldset
        disabled={disabled}
        aria-describedby={invalid ? 'world-geometry-status' : undefined}
        className="grid grid-cols-2 gap-4"
      >
        <legend className="sr-only">{t('geometry')}</legend>
        {geometryFields.map((field) => (
          <div key={field} className="min-w-0 space-y-2">
            <Label htmlFor={`world-${field}`}>{t(field)}</Label>
            <Input
              id={`world-${field}`}
              name={field}
              type="number"
              step="any"
              inputMode="decimal"
              placeholder={t(placeholderKeys[field])}
              defaultValue={object[field]}
            />
          </div>
        ))}
        <div className="min-w-0 space-y-2">
          <Label htmlFor="world-heading">{t('heading')}</Label>
          <select
            id="world-heading"
            name="heading"
            className={selectClass}
            defaultValue={object.heading}
          >
            {headings.map((heading) => (
              <option key={heading} value={heading}>
                {heading}°
              </option>
            ))}
          </select>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={disabled}>
          {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
          {t('save')}
        </Button>
        <p
          id="world-geometry-status"
          role="status"
          className={
            invalid
              ? 'text-destructive text-sm'
              : 'text-muted-foreground text-sm'
          }
        >
          {status !== 'idle' && t(status)}
        </p>
      </div>
    </form>
  );
}
