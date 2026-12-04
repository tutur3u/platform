'use client';
import { Navigation } from '@tuturuuu/icons';
import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import { Dialog, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { type ReactNode, useRef, useState } from 'react';
import type { RoomNavigation } from '../hooks/use-room-navigation';
import { ControlButton } from './control-button';
import {
  type FollowSummonNavigation,
  FollowSummonPanel,
} from './follow-summon-panel';

/**
 * The one Follow & Summon entry for the More menu and the panel it opens
 * (mounted outside the menu so closing the menu keeps it open). Everyone has
 * the entry: hosts and co-hosts lead and summon from it, everyone else sees
 * whom they follow and their auto-follow choice. `open` also starts from an
 * activity, which becomes the Summon destination.
 */
export function useRoomNavigationControls(nav: FollowSummonNavigation): {
  menu: ReactNode;
  dialogs: ReactNode;
  open: (view?: MeetRoomView, returnFocus?: HTMLButtonElement | null) => void;
} {
  const t = useTranslations('meet.call');
  const [dialog, setDialog] = useState<{ preset?: MeetRoomView } | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const open = (preset?: MeetRoomView, origin?: HTMLButtonElement | null) => {
    returnFocus.current = origin ?? null;
    setDialog({ preset });
  };
  // A host or co-host alone has nobody to lead or summon; the row says so
  // in place instead of opening an empty panel.
  const alone =
    nav.canManage && !nav.others.length && !nav.leading && !nav.following;
  const detail = nav.leading
    ? t('follow.presenting_short', { count: nav.followers.length })
    : nav.following
      ? nav.following.name
      : undefined;
  return {
    open,
    menu: (
      <ControlButton
        icon={Navigation}
        label={t('follow.title')}
        detail={detail}
        locked={alone}
        note={alone ? t('navigation.alone_row') : undefined}
        opens="dialog"
        onClick={() => open()}
      />
    ),
    dialogs: (
      <Dialog
        open={dialog !== null}
        onOpenChange={(next) => {
          if (!next) setDialog(null);
        }}
      >
        <LocalizedDialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            const origin = returnFocus.current;
            returnFocus.current = null;
            if (!origin?.isConnected) return;
            event.preventDefault();
            origin.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('follow.title')}</DialogTitle>
          </DialogHeader>
          {dialog && (
            <FollowSummonPanel
              nav={nav}
              preset={dialog.preset}
              onDone={() => setDialog(null)}
            />
          )}
        </LocalizedDialogContent>
      </Dialog>
    ),
  };
}

const bar =
  'flex items-center gap-2 border-b bg-foreground px-3 py-1.5 text-background text-sm sm:px-4';
const barButton =
  'h-8 rounded-full bg-background/15 text-background hover:bg-background/25 hover:text-background';

/**
 * Slim notice above the main area for this person's follow state: following
 * someone (Return to my view), led by a presenter they do not follow right
 * now (Follow), or presenting to others (Stop presenting).
 */
export function FollowBanner({ nav }: { nav: RoomNavigation }) {
  const t = useTranslations('meet.call.follow');
  const state = nav.leading
    ? {
        text: t('presenting', { count: nav.followers.length }),
        action: t('stop_presenting'),
        onClick: nav.stopLeading,
      }
    : nav.following
      ? {
          text: t('banner', {
            name: nav.following.name,
            surface: nav.surfaceName,
          }),
          action: t('return'),
          onClick: nav.stopFollowing,
        }
      : nav.presenter
        ? {
            text: t('presenter', { name: nav.presenter.name }),
            action: t('accept'),
            onClick: nav.follow,
          }
        : null;
  if (!state) return null;
  return (
    <output className={bar}>
      <Navigation className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{state.text}</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={barButton}
        onClick={state.onClick}
      >
        {state.action}
      </Button>
    </output>
  );
}
