'use client';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import type { AttendeesFilter } from '../lib/trusted-attendees';

const FILTERS = ['all', 'in_call', 'trusted'] as const;

/**
 * All, In call and Trusted, as chips over the attendee list. They wrap onto a
 * second line in a narrow panel so the Permissions button keeps its place.
 */
export function AttendeesFilterChips({
  value,
  counts,
  onChange,
}: {
  value: AttendeesFilter;
  counts: Record<AttendeesFilter, number>;
  onChange: (value: AttendeesFilter) => void;
}) {
  const t = useTranslations('meet.call.people_panel');
  return (
    <ToggleGroup
      type="single"
      size="sm"
      aria-label={t('filter_label')}
      data-attendees-filter=""
      className="min-w-0 flex-1 flex-wrap justify-start gap-1"
      value={value}
      onValueChange={(next) => {
        const match = FILTERS.find((filter) => filter === next);
        if (match) onChange(match);
      }}
    >
      {FILTERS.map((filter) => (
        <ToggleGroupItem
          key={filter}
          value={filter}
          // oxlint-disable-next-line shadcn/no-restyle -- chips: rounded, count-carrying toggle items
          className="h-7 shrink-0 gap-1 rounded-full border first:rounded-full last:rounded-full px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10 data-[state=on]:text-primary pointer-coarse:h-9"
        >
          {t(`filter_${filter}`)}
          <span className="text-muted-foreground tabular-nums">
            {counts[filter]}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
