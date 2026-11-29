import { Badge } from '@tuturuuu/ui/badge';
import type { WorldsLocale, WorldsTranslator } from '../../i18n/messages.ts';
import { ArrowRightIcon } from '../shell/icons.tsx';
import { withWorldsLocale } from '../shell/paths.ts';
import { worldsSectionIcons } from '../shell/WorldsSectionNav.tsx';
import type { HubDestination } from './hub-model.ts';

type HubDestinationCardProps = {
  destination: HubDestination;
  t: WorldsTranslator;
  locale: WorldsLocale;
};

export function HubDestinationCard({
  destination,
  t,
  locale,
}: HubDestinationCardProps) {
  const Icon = worldsSectionIcons[destination.id];
  const titleId = `hub-destination-${destination.id}`;
  const descriptionId = `${titleId}-description`;
  return (
    <a
      href={withWorldsLocale(destination.href, locale)}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-destination={destination.id}
      className="group flex h-full flex-col gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground shadow-elevation-1 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="size-5" />
        </span>
        <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </div>
      <div className="space-y-1">
        <h3 id={titleId} className="font-semibold text-base tracking-tight">
          {t(`hub.destinations.${destination.id}.title`)}
        </h3>
        <p id={descriptionId} className="text-muted-foreground text-sm">
          {t(`hub.destinations.${destination.id}.description`)}
        </p>
      </div>
      <ul className="mt-auto flex flex-wrap gap-1.5">
        {destination.capabilities.map((capability) => (
          <li key={capability}>
            <Badge variant={capability === 'live' ? 'success' : 'outline'}>
              {t(`hub.capabilities.${capability}`)}
            </Badge>
          </li>
        ))}
      </ul>
    </a>
  );
}
