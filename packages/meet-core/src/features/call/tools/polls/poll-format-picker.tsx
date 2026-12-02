'use client';

import {
  AlignLeft,
  ChevronDown,
  CircleDot,
  Cloud,
  type LucideIcon,
  MessageSquareText,
  SquareCheck,
  Star,
  TextCursorInput,
} from '@tuturuuu/icons';
import type { PollDefinition } from '@tuturuuu/realtime/meet/room-polls';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { ActivityDropdownMenu } from '../../stage-layout/activity-dropdown-menu';

type PollType = PollDefinition['type'];

const PRIMARY = [
  ['single_choice', CircleDot],
  ['multiple_choice', SquareCheck],
  ['short_answer', TextCursorInput],
  ['long_answer', AlignLeft],
] as const satisfies readonly (readonly [PollType, LucideIcon])[];
const MORE = [
  ['open_text', MessageSquareText],
  ['rating', Star],
  ['word_cloud', Cloud],
] as const satisfies readonly (readonly [PollType, LucideIcon])[];

const isPollType = (value: string): value is PollType =>
  [...PRIMARY, ...MORE].some(([type]) => type === value);

/**
 * The poll format as a set of tiles: single choice, multiple choice,
 * short answer and long answer, with open text, rating and word cloud under
 * More. Short and long answers get Mira's room-wide analysis.
 */
export function PollFormatPicker({
  value,
  onChange,
  labelledBy,
}: {
  value: PollType;
  onChange: (type: PollType) => void;
  labelledBy: string;
}) {
  const t = useTranslations('meet.call.polls');
  const more = MORE.find(([type]) => type === value);
  const MoreIcon = more?.[1];
  return (
    <div className="flex items-stretch gap-2">
      <ToggleGroup
        type="single"
        layout="tiles"
        aria-labelledby={labelledBy}
        className="min-w-0 flex-1 grid-cols-2 @xs:grid-cols-4"
        value={more ? '' : value}
        onValueChange={(next) => isPollType(next) && onChange(next)}
      >
        {PRIMARY.map(([type, Icon]) => (
          <ToggleGroupItem
            key={type}
            value={type}
            // oxlint-disable-next-line shadcn/no-restyle -- tiles stack the icon over a wrapping label
            className="h-auto min-h-11 min-w-0 flex-col gap-1 whitespace-normal px-1.5 py-2 text-center text-xs leading-tight"
          >
            <Icon aria-hidden className="size-4" />
            {t(type)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ActivityDropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label={more ? undefined : t('format_more')}
            title={t('format_more')}
            className={cn(
              // The menu trigger replaces the button slot, so the tile corner is set here.
              // oxlint-disable-next-line shadcn/no-restyle -- matches the format tiles beside it
              'h-auto min-h-11 shrink-0 gap-1 rounded-md px-2.5 text-xs',
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              more && 'bg-accent text-accent-foreground'
            )}
          >
            {more && MoreIcon && (
              <>
                <MoreIcon aria-hidden className="size-4" />
                <span className="sr-only @xs:not-sr-only">{t(more[0])}</span>
              </>
            )}
            <ChevronDown aria-hidden className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup
            value={more?.[0] ?? ''}
            onValueChange={(next) => isPollType(next) && onChange(next)}
          >
            {MORE.map(([type, Icon]) => (
              <DropdownMenuRadioItem key={type} value={type}>
                <Icon aria-hidden className="size-4" />
                {t(type)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </ActivityDropdownMenu>
    </div>
  );
}
