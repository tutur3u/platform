import { cn } from '@tuturuuu/utils/format';
import { AccentBadge } from './accent-badge';
import { ActionLink } from './action-link';
import type { DownloadLabels, DownloadOption } from './download-option';
import { PLATFORM_ACCENTS } from './platform-accent';
import { PlatformIcon } from './platform-icon';
import { RowDetails } from './row-details';

export function PlatformCard({
  option,
  labels,
  className,
}: {
  option: DownloadOption;
  labels: DownloadLabels;
  className?: string;
}) {
  const accent = PLATFORM_ACCENTS[option.platform];
  return (
    <li
      data-platform={option.platform}
      className={cn(
        'flex min-w-0 flex-col rounded-2xl border bg-background/80 bg-linear-to-br to-60% to-transparent p-4 transition-colors',
        accent.card,
        className
      )}
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-xl',
            accent.tile
          )}
        >
          <PlatformIcon platform={option.platform} className="size-4" />
        </span>
        <h3 className="min-w-0 flex-1 truncate font-medium text-sm">
          {option.name}
        </h3>
        {option.beta && (
          <AccentBadge platform={option.platform}>{labels.beta}</AccentBadge>
        )}
      </div>
      <div className="mt-3 space-y-1 text-muted-foreground text-xs">
        {option.meta.length > 0 && <p>{option.meta.join(' · ')}</p>}
        <p>{option.requirements}</p>
      </div>
      <RowDetails option={option} labels={labels} />
      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-4">
        {option.action ? (
          <ActionLink
            action={option.action}
            newTabLabel={labels.newTab}
            compact
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border bg-background/70 px-3 font-medium text-sm transition-colors hover:bg-accent"
          />
        ) : (
          <span className="text-muted-foreground text-sm">
            {labels.unavailable}
          </span>
        )}
        {option.betaAction && (
          <ActionLink
            action={option.betaAction}
            newTabLabel={labels.newTab}
            compact
            className="inline-flex items-center gap-1 rounded text-xs underline-offset-4 hover:underline"
          />
        )}
      </div>
    </li>
  );
}
