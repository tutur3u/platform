import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { useId, useState } from 'react';
import type { RoomState } from '../../multiplayer/room-client.ts';
import type { WorldsTranslator } from '../../i18n/messages.ts';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  UsersIcon,
} from '../shell/icons.tsx';
import { EXPLORE_MOVE_STEP } from './explore-model.ts';
import { type HallAccount, readHallAccount } from './explore-sign-in.ts';

const MOVES = [
  {
    id: 'north',
    dx: 0,
    dz: -EXPLORE_MOVE_STEP,
    Icon: ArrowUpIcon,
    area: 'col-start-2',
  },
  {
    id: 'west',
    dx: -EXPLORE_MOVE_STEP,
    dz: 0,
    Icon: ArrowLeftIcon,
    area: 'col-start-1',
  },
  {
    id: 'south',
    dx: 0,
    dz: EXPLORE_MOVE_STEP,
    Icon: ArrowDownIcon,
    area: 'col-start-2',
  },
  {
    id: 'east',
    dx: EXPLORE_MOVE_STEP,
    dz: 0,
    Icon: ArrowRightIcon,
    area: 'col-start-3',
  },
] as const;

type ExploreMultiplayerHudProps = {
  t: WorldsTranslator;
  room: RoomState;
  loginHref: string;
  /** Why the last move was not sent, if it was blocked. */
  notice?: string | null;
  onJoin: (binding: string) => void;
  onLeave: () => void;
  onMove: (dx: number, dz: number) => void;
};

export function ExploreMultiplayerHud({
  t,
  room,
  loginHref,
  notice,
  onJoin,
  onLeave,
  onMove,
}: ExploreMultiplayerHudProps) {
  const [account, setAccount] = useState<
    'idle' | 'checking' | 'failed' | HallAccount
  >('idle');

  async function checkAccount() {
    setAccount('checking');
    setAccount((await readHallAccount()) ?? 'failed');
  }

  const inRoom = room.status === 'joining' || room.status === 'joined';
  const failed = room.status === 'expired' || room.status === 'unavailable';
  const hintId = useId();
  const status = t(`explore.hud.status.${room.status}`);
  return (
    <section
      aria-labelledby="explore-hud-title"
      data-room-status={room.status}
      className="space-y-3 rounded-lg border border-border bg-card p-4 text-card-foreground shadow-elevation-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="explore-hud-title"
          className="font-semibold text-base tracking-tight"
        >
          {t('explore.hud.title')}
        </h2>
        {room.status === 'joined' && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground text-sm">
            <UsersIcon className="size-4" />
            {t('explore.hud.nearby', { count: room.peers.length })}
          </span>
        )}
      </div>

      {failed && (
        <Alert variant={room.status === 'expired' ? 'warning' : 'destructive'}>
          <AlertDescription>{status}</AlertDescription>
        </Alert>
      )}
      {/* Stays mounted so screen readers hear each later status change. */}
      <p
        role="status"
        className={failed ? 'sr-only' : 'text-muted-foreground text-sm'}
      >
        {failed ? '' : status}
      </p>

      <div className="flex flex-wrap gap-2">
        {!inRoom && (
          <Button asChild variant="outline" size="sm">
            <a href={loginHref}>{t('explore.hud.sign_in')}</a>
          </Button>
        )}
        {inRoom ? (
          <Button type="button" variant="secondary" size="sm" onClick={onLeave}>
            {t('explore.hud.leave')}
          </Button>
        ) : typeof account === 'string' ? (
          <Button
            type="button"
            size="sm"
            disabled={account === 'checking'}
            onClick={checkAccount}
          >
            {account === 'checking'
              ? t('explore.hud.checking')
              : t('explore.hud.check_account')}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            className="h-auto max-w-full whitespace-normal break-all"
            onClick={() => {
              setAccount('idle');
              onJoin(account.binding);
            }}
          >
            {t('explore.hud.join', { account: account.label })}
          </Button>
        )}
      </div>

      {account === 'failed' && (
        <p role="alert" className="text-destructive text-sm">
          {t('explore.hud.check_failed')}
        </p>
      )}

      {room.status === 'joined' && (
        <fieldset className="space-y-2" aria-describedby={hintId}>
          <legend className="font-medium text-sm">
            {t('explore.hud.movement_label')}
          </legend>
          <div className="grid w-fit grid-cols-3 gap-1">
            {MOVES.map(({ id, dx, dz, Icon, area }) => (
              <Button
                key={id}
                type="button"
                variant="outline"
                size="icon"
                className={area}
                aria-label={t(`explore.hud.directions.${id}`)}
                title={t(`explore.hud.directions.${id}`)}
                onClick={() => onMove(dx, dz)}
              >
                <Icon />
              </Button>
            ))}
          </div>
          <div>
            <p id={hintId} className="text-muted-foreground text-xs">
              {t('explore.hud.keyboard_hint')}
            </p>
            <p
              role="status"
              data-testid="explore-hud-notice"
              className={notice ? 'mt-2 text-sm text-warning' : 'sr-only'}
            >
              {notice}
            </p>
          </div>
        </fieldset>
      )}
    </section>
  );
}
