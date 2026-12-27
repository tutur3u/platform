import { Cloud, Laptop, Pin } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useId, useState } from 'react';
import {
  homeOf,
  isPartId,
  type OpenId,
} from '../../../../../src/shared/apps/list';
import { tileInfo } from '../../../../../src/shared/apps/tile-info';
import { appName, nameHere } from '../../../../../src/shared/apps/words';
import { useI18n } from '../../i18n';
import { AppLogo } from './app-logo';

const labels = {
  both: 'apps.both',
  offline: 'apps.localOnly',
  online: 'apps.online',
} as const;

export function AppTile({
  app,
  isHere,
  pinned,
  reachable,
  onOpen,
  onOpenHere,
  onPin,
  onReach,
}: {
  /** A part shows its new home, and opens its own page. */
  app: OpenId;
  isHere: boolean;
  pinned: boolean;
  /** Tab stays on the active tile and its actions. Arrows move between tiles. */
  reachable: boolean;
  onOpen: () => void;
  onOpenHere?: () => void;
  onPin?: () => void;
  onReach: () => void;
}) {
  const { t, language } = useI18n();
  const [showTip, setShowTip] = useState(false);
  const hintId = useId();
  const info = tileInfo(app, isHere);
  if (!info) return null;
  const home = isPartId(app) ? homeOf(app) : app;
  const name = (isHere ? nameHere : appName)(home, language);
  const pinName = t(pinned ? 'apps.unpin' : 'apps.pin', { app: name });
  const stop = reachable ? undefined : -1;
  const mode = info.connection;
  const hint = t(app === 'lumen' ? 'apps.model' : labels[mode]);
  return (
    <li className="@container relative h-18 min-w-0" onFocus={onReach}>
      <button
        type="button"
        data-app-tile={app}
        aria-describedby={hintId}
        tabIndex={stop}
        onClick={onOpen}
        className="flex size-full items-start gap-2 rounded-[14px] p-2 pt-1.5 pr-9 text-left hover:bg-accent"
      >
        <AppLogo
          app={home}
          className="size-11 @max-[14rem]:size-9 @max-[12rem]:size-7"
        />
        <span className="min-w-0">
          <span className="block truncate font-bold text-sm">{name}</span>
          <span
            className={`text-[0.8125rem] text-muted-foreground leading-4.5 ${onOpenHere ? 'block truncate' : 'line-clamp-2'}`}
          >
            {info[language]}
          </span>
        </span>
      </button>
      <span id={hintId} hidden>
        {hint}
      </span>
      {onPin && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              tabIndex={stop}
              aria-label={pinName}
              onClick={onPin}
              className={`absolute top-1 right-1 size-8 ${pinned ? 'text-foreground' : 'text-muted-foreground'}`}
            >
              <Pin
                className={pinned ? 'fill-current' : undefined}
                aria-hidden="true"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{pinName}</TooltipContent>
        </Tooltip>
      )}
      <Tooltip open={showTip} onOpenChange={setShowTip}>
        <TooltipTrigger
          type="button"
          aria-label={`${name} · ${hint}`}
          data-connection={mode}
          tabIndex={stop}
          onClick={(event) => {
            event.preventDefault();
            setShowTip(true);
          }}
          className="absolute right-1 bottom-1 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {mode === 'online' ? (
            <Cloud className="size-4" aria-hidden="true" />
          ) : (
            <Laptop className="size-4" aria-hidden="true" />
          )}
          {mode === 'both' && (
            <Cloud
              className="absolute top-1 right-1 size-3 fill-background"
              aria-hidden="true"
            />
          )}
        </TooltipTrigger>
        <TooltipContent className="max-w-56 text-balance">
          {hint}
        </TooltipContent>
      </Tooltip>
      {onOpenHere && (
        <Button
          variant="ghost"
          tabIndex={stop}
          aria-label={t('apps.alsoOf', { app: name })}
          onClick={onOpenHere}
          className="absolute bottom-0 left-14 h-7 max-w-[calc(100%-5.75rem)] px-1 font-normal text-muted-foreground text-xs @max-[14rem]:left-12 @max-[14rem]:max-w-[calc(100%-5.25rem)] @max-[12rem]:left-10 @max-[12rem]:max-w-[calc(100%-4.75rem)]"
        >
          <span className="truncate">{t('apps.also')}</span>
        </Button>
      )}
    </li>
  );
}
