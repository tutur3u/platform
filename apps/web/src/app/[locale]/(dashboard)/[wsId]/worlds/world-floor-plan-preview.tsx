'use client';

import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { cn } from '@tuturuuu/utils/format';
import { objectBounds, type World, type WorldObject } from '@tuturuuu/worlds';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useId, useState } from 'react';

/** Matches "23", "b23" or "stage" against object ids, ignoring case and leading zeros. */
export function matchesObject(object: WorldObject, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const id = object.id.toLowerCase();
  if (id.includes(needle)) return true;
  const digits = id.replace(/\D/g, '');
  return (
    /^\d+$/.test(needle) && digits !== '' && Number(digits) === Number(needle)
  );
}

function objectTone(object: WorldObject, selected: boolean, preview: boolean) {
  if (selected || preview) {
    return selected
      ? 'fill-dynamic-orange/30 stroke-dynamic-orange'
      : 'fill-dynamic-orange/10 stroke-dynamic-orange/60';
  }
  return object.kind === 'booth'
    ? 'fill-card stroke-border hover:fill-accent'
    : 'fill-dynamic-blue/10 stroke-dynamic-blue';
}

export function WorldFloorPlanPreview({
  world,
  selectedId,
  disabled = false,
  preview = false,
  onSelect,
}: {
  world: World;
  selectedId?: string;
  disabled?: boolean;
  preview?: boolean;
  onSelect?: (id: string) => void;
}) {
  const t = useTranslations('worlds.editor');
  const id = useId();
  const [query, setQuery] = useState('');
  const matches = world.objects.filter((object) =>
    matchesObject(object, query)
  );
  const interactive = Boolean(onSelect) && !disabled;

  function choose(objectId: string) {
    if (interactive) onSelect?.(objectId);
  }

  function handleKey(event: KeyboardEvent, objectId: string) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    choose(objectId);
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-search`} className="sr-only">
          {t('plan_search')}
        </Label>
        <Input
          id={`${id}-search`}
          type="search"
          value={query}
          placeholder={t('plan_search_placeholder')}
          aria-describedby={`${id}-matches`}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            const [first] = matches;
            if (first && query.trim()) choose(first.id);
          }}
        />
        <p
          id={`${id}-matches`}
          role="status"
          className="text-muted-foreground text-xs"
        >
          {query.trim() ? t('plan_matches', { count: matches.length }) : null}
        </p>
      </div>
      <svg
        role="group"
        aria-label={preview ? t('plan_preview_label') : t('plan_label')}
        viewBox={`0 0 ${world.bounds.width} ${world.bounds.depth}`}
        className="h-auto w-full rounded-md border border-border bg-background"
      >
        {world.objects.map((object) => {
          const { min, max } = objectBounds(object);
          const selected = object.id === selectedId;
          const dimmed = query.trim() !== '' && !matches.includes(object);
          return (
            <g
              key={object.id}
              role={interactive ? 'button' : 'img'}
              tabIndex={interactive ? 0 : undefined}
              aria-label={t('plan_object', { id: object.id })}
              aria-pressed={interactive ? selected : undefined}
              className={cn(
                'outline-none focus-visible:[&>rect]:stroke-ring',
                interactive && 'cursor-pointer',
                dimmed && 'opacity-30'
              )}
              onClick={() => choose(object.id)}
              onKeyDown={(event) => handleKey(event, object.id)}
            >
              <rect
                x={min.x}
                y={min.z}
                width={max.x - min.x}
                height={max.z - min.z}
                vectorEffect="non-scaling-stroke"
                className={cn(
                  'stroke-1',
                  objectTone(object, selected, preview)
                )}
              />
              <text
                x={object.x}
                y={object.z}
                aria-hidden="true"
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={0.8}
                className="pointer-events-none hidden fill-muted-foreground sm:inline"
              >
                {object.kind === 'booth'
                  ? object.id.replace(/\D/g, '') || object.id
                  : object.kind === 'platform'
                    ? t('plan_stage')
                    : null}
              </text>
            </g>
          );
        })}
        {world.spawns.map((spawn, index) => (
          <circle
            key={`${spawn.x}:${spawn.z}:${index}`}
            cx={spawn.x}
            cy={spawn.z}
            r={0.45}
            role="img"
            aria-label={t('plan_spawn')}
            className="fill-dynamic-blue"
          />
        ))}
      </svg>
    </div>
  );
}
