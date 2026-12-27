import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useRef, useState } from 'react';
import { percentDone } from '../lib/work-view';
import { useWork, useWorkWords } from '../work-api';
import { WorkIcon } from './work-icon';
import { WorkList } from './work-list';

/** The sign for everything that takes time, and the list behind it. It is always there, so nothing moves when work begins. */
export function WorkCircle({ className, side = 'top', onOpen }: { className: string; side?: 'top' | 'right' | 'bottom'; onOpen?: () => void }) {
  const { first, jobs, files, sign, known } = useWork();
  const { t, says, quiet } = useWorkWords();
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const line = first ? says(first) : sign === 'done' ? t('work.done') : known ? quiet(files) : '';
  const second = first?.current ?? (jobs.length > 1 ? t(jobs.length === 2 ? 'work.moreOne' : 'work.more', { n: jobs.length - 1 }) : undefined);
  const close = () => { setOpen(false); onOpen?.(); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* Focus that returns from the closed list would show the words again without being asked. */}
      <Tooltip open={tip && !open} onOpenChange={(next) => setTip(next && Boolean(trigger.current?.matches(':hover, :focus-visible')))}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button ref={trigger} type="button" className={`${className} data-[state=open]:bg-accent`} data-work-circle="" data-sidebar-action="work" aria-label={[t('work.title'), line].filter(Boolean).join(': ')}>
              <WorkIcon sign={sign} percent={first && percentDone(first)} />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side={side} collisionPadding={8} className="max-w-72">
          <p className="tabular-nums [overflow-wrap:anywhere]">{line || t('work.title')}</p>
          {second && <p className="truncate opacity-75">{second}</p>}
        </TooltipContent>
      </Tooltip>
      <PopoverContent data-sidebar-floating="" data-work-list="" align="end" side={side} collisionPadding={8} aria-label={t('work.title')}
        className="flex max-h-[min(36rem,var(--radix-popover-content-available-height))] w-96 max-w-[calc(100vw-1rem)] flex-col p-0">
        <WorkList close={close} />
      </PopoverContent>
    </Popover>
  );
}
