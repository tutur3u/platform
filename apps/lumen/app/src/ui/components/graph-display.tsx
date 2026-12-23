import { Boxes, CalendarRange, type LucideIcon, Shapes, Workflow } from '@tuturuuu/icons/lucide';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useId } from 'react';
import { useI18n } from '../i18n';
import { ARRANGEMENTS, type Arrangement } from '../lib/graph-arrange';
import { GraphButton } from './graph-row';

const ICONS: Record<Arrangement, LucideIcon> = { groups: Workflow, projects: Boxes, time: CalendarRange };

/** How the graph is laid out and what is drawn on it, behind one button. */
export function GraphDisplay({ arrangement, onArrangement, hasProjects, suggested, onSuggested, suggestions, compact }: {
  /** In the row over the full-screen graph. */
  compact?: boolean;
  arrangement: Arrangement;
  onArrangement: (arrangement: Arrangement) => void;
  hasProjects: boolean;
  suggested: boolean;
  onSuggested: (on: boolean) => void;
  /** How many suggested links there are to show. */
  suggestions: number;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <GraphButton compact={compact} label={t('graph.display')}><Shapes aria-hidden="true" /></GraphButton>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} aria-label={t('graph.display')} className="w-[min(20rem,calc(100vw-1rem))] space-y-4 p-4">
        <fieldset>
          <legend className="mb-2 font-medium text-sm">{t('graph.layout')}</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {ARRANGEMENTS.map((item) => {
              const Icon = ICONS[item];
              const on = item === arrangement;
              return (
                <button key={item} type="button" aria-pressed={on} disabled={item === 'projects' && !hasProjects} onClick={() => onArrangement(item)}
                  className={cn('flex flex-col items-center gap-1.5 rounded-md border px-1 py-2.5 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
                    on && 'border-foreground bg-secondary font-medium text-secondary-foreground')}>
                  <Icon aria-hidden="true" className="size-5" />{t(`graph.layout.${item}`)}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-muted-foreground text-xs">{t(`graph.layout.${arrangement}Hint`)}</p>
        </fieldset>
        {suggestions > 0 && <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-suggested`}>{t('graph.showSuggested', { n: suggestions })}</Label>
          <Switch id={`${id}-suggested`} checked={suggested} onCheckedChange={onSuggested} />
        </div>}
        <p className="text-muted-foreground text-xs">{t('graph.sizeHint')}</p>
      </PopoverContent>
    </Popover>
  );
}
