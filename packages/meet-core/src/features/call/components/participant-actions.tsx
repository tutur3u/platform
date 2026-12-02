'use client';

import {
  Ellipsis,
  Mic,
  MicOff,
  MonitorUp,
  Navigation,
  ShieldCheck,
  ShieldOff,
  UserMinus,
  UserRoundCheck,
  Video,
} from '@tuturuuu/icons';
import type {
  MeetRealtimePresence,
  MeetRoomSettings,
} from '@tuturuuu/realtime/meet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button, buttonVariants } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { meetParticipantName } from '../lib/participant-identity';
import type { RoomNavigation } from '../hooks/use-room-navigation';

type Override = NonNullable<MeetRoomSettings['mediaOverrides']>[string];

/** Follow & Summon for one person, from the room navigation hook. */
export type ParticipantNavigation = Pick<
  RoomNavigation,
  'allowed' | 'paused' | 'leading' | 'summon' | 'startLeading'
>;

/** Per-person media allowances, each led by its icon like the other items. */
const MEDIA_OVERRIDES = [
  { kind: 'mic', Icon: Mic },
  { kind: 'camera', Icon: Video },
  { kind: 'screen', Icon: MonitorUp },
] as const;

/**
 * Checkbox items reserve a left gutter for their check mark; move the mark to
 * the right so each icon lines up with the icons of the plain items.
 */
const MEDIA_OVERRIDE_ITEM_CLASS =
  'pr-8 pl-2 [&>span:first-child]:right-2 [&>span:first-child]:left-auto';

export function ParticipantActions({
  person,
  settings,
  onMute,
  onRemove,
  onMediaOverride,
  onPromote,
  onRoomAdmin,
  navigation,
  open,
  onOpenChange,
  triggerTabIndex,
}: {
  person: MeetRealtimePresence;
  settings?: MeetRoomSettings;
  onMute: (id: string) => void;
  onRemove: (id: string) => void;
  onMediaOverride?: (id: string, override: Override) => void;
  onPromote?: (id: string) => void;
  onRoomAdmin?: (id: string, admin: boolean) => void;
  navigation?: ParticipantNavigation;
  /** Controls the menu from outside, e.g. Enter on a roster row. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  triggerTabIndex?: number;
}) {
  const t = useTranslations('meet.call');
  const labels = useLargeRoomLabels();
  const [ownOpen, setOwnOpen] = useState(false);
  const menuOpen = open ?? ownOpen;
  const setMenuOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const lead = navigation?.allowed && !navigation.paused ? navigation : null;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const canOverride =
    onMediaOverride &&
    person.role === 'speaker' &&
    !person.canManageParticipants;
  const override = settings?.mediaOverrides?.[person.userId];
  const inherited = person.accountId
    ? settings?.mediaOverrides?.[person.accountId]
    : undefined;

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            tabIndex={triggerTabIndex}
            aria-label={t('room_tools.member_actions', {
              name: meetParticipantName(person.displayName, person),
            })}
            className="size-8 shrink-0 pointer-coarse:size-11"
            size="icon"
            type="button"
            variant="ghost"
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (confirmOpen) event.preventDefault();
          }}
        >
          {person.role === 'viewer' && onPromote && (
            <DropdownMenuItem onSelect={() => onPromote(person.userId)}>
              {t('promote_to_speaker')}
            </DropdownMenuItem>
          )}
          {onRoomAdmin && person.role !== 'host' && !person.guest && (
            <DropdownMenuItem
              onSelect={() => onRoomAdmin(person.userId, !person.roomAdmin)}
            >
              {person.roomAdmin ? <ShieldOff /> : <ShieldCheck />}
              {t(
                person.roomAdmin
                  ? 'people_panel.remove_room_admin'
                  : 'people_panel.make_room_admin'
              )}
            </DropdownMenuItem>
          )}
          {person.media.audioEnabled && (
            <DropdownMenuItem
              onSelect={() => {
                setMenuOpen(false);
                onMute(person.userId);
              }}
            >
              <MicOff />
              {t('mute_participant', {
                name: meetParticipantName(person.displayName, person),
              })}
            </DropdownMenuItem>
          )}
          {lead && (
            <>
              <DropdownMenuItem onSelect={() => lead.summon([person.userId])}>
                <Navigation />
                {t('people_panel.summon')}
              </DropdownMenuItem>
              {!lead.leading && (
                <DropdownMenuItem
                  onSelect={() => lead.startLeading([person.userId])}
                >
                  <UserRoundCheck />
                  {t('people_panel.lead')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          {canOverride && (
            <>
              {MEDIA_OVERRIDES.map(({ kind, Icon }) => (
                <DropdownMenuCheckboxItem
                  key={kind}
                  data-media-override={kind}
                  className={MEDIA_OVERRIDE_ITEM_CLASS}
                  checked={override?.[kind] ?? inherited?.[kind] ?? false}
                  onCheckedChange={(value) =>
                    onMediaOverride(person.userId, { [kind]: value === true })
                  }
                  onSelect={(event) => event.preventDefault()}
                >
                  <Icon className="text-muted-foreground" />
                  {labels(`allow_${kind}`)}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setConfirmOpen(true);
              setMenuOpen(false);
            }}
          >
            <UserMinus />
            {t('remove_participant')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('remove_participant')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('room_tools.confirm_remove', {
                name: meetParticipantName(person.displayName, person),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              // oxlint-disable-next-line shadcn/require-static-classes -- pin-2c follow-up: design-preserving refactor
              className={buttonVariants({ variant: 'destructive' })}
              onClick={() => onRemove(person.userId)}
            >
              {t('remove_participant')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
