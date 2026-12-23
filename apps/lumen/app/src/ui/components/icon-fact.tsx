import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { type ComponentProps, createContext, type KeyboardEvent, type ReactElement, type ReactNode, useContext } from 'react';
import './models.css';

type Icon = (props: { className?: string; 'aria-hidden'?: 'true' }) => ReactNode;

const InFacts = createContext(false);

/** Facts about one thing. Tab stops here once, and the arrow keys go from one fact to the next. */
export function Facts({ label, children }: { label: string; children: ReactNode }) {
  const move = (event: KeyboardEvent<HTMLUListElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const facts = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-fact]')];
    const next = facts[facts.indexOf(document.activeElement as HTMLElement) + step];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  return <InFacts value={true}><ul aria-label={label} className="facts" onKeyDown={move}>{children}</ul></InFacts>;
}

/** A small bar for a share between 0 and 1. The figure is always written beside it, so it is hidden from screen readers. */
function FactBar({ part }: { part: number }) {
  return (
    <svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" className="fact-bar">
      <rect width="100" height="10" />
      <rect width={100 * Math.min(1, Math.max(0, part))} height="10" />
    </svg>
  );
}

/** One fact as a small icon, with a word or a bar beside it when the icon alone would not be enough. */
export function Fact({ icon: Mark, tip, text, part, tone, first = false }: { icon: Icon; tip: string; text?: string; part?: number; tone?: 'good' | 'warning' | 'bad'; first?: boolean }) {
  const grouped = useContext(InFacts);
  const mark = (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" data-fact="" aria-label={tip} tabIndex={!grouped || first ? 0 : -1} className="fact" data-tone={tone}>
          <Mark aria-hidden="true" className="size-3.5 shrink-0" />
          {part !== undefined && <FactBar part={part} />}
          {text && <span className="whitespace-nowrap tabular-nums">{text}</span>}
        </span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
  return grouped ? <li>{mark}</li> : mark;
}

/** A small button that shows only an icon. Its name is in the tooltip and for screen readers. */
export function IconButton({ label, icon: Mark, spin, className, ...props }: { label: string; icon: Icon; spin?: boolean } & ComponentProps<typeof Button>) {
  return (
    <Tip label={label}>
      <Button type="button" variant="ghost" size="icon" className={cn('size-8', className)} aria-label={label} {...props} data-slot="button">
        <Mark aria-hidden="true" className={cn('size-4', spin && 'motion-safe:animate-spin')} />
      </Button>
    </Tip>
  );
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent>{label}</TooltipContent></Tooltip>;
}
