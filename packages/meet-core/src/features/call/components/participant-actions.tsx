'use client';

import {
  BadgeX,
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
import { canReceiveMeetRoomAdmin } from '@tuturuuu/realtime/meet';
import { toast } from '@tuturuuu/ui/sonner';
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

export function ParticipantActions({
  person,
  settings,
  onMute,
  onRemove,
  onMediaOverride,
  onPromote,
  onRoomAdmin,
  onUntrust,
  navigation,
  open,
  onOpenChange,
  triggerTabIndex,
}: {
  person: MeetRealtimePresence;
  settings?: MeetRoomSettings;
  onMute?: (id: string) => void;
  onRemove?: (id: string) => void;
  onMediaOverride?: (id: string, override: Override) => void;
  onPromote?: (id: string) => void;
  onRoomAdmin?: (id: string, admin: boolean) => Promise<void>;
  /** Removes this person from the host's trusted list. */
  onUntrust?: () => void;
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
          {onRoomAdmin && canReceiveMeetRoomAdmin(person) && (
            <DropdownMenuItem
              onSelect={async () => {
                try {
                  await onRoomAdmin(person.userId, !person.roomAdmin);
                } catch {
                  toast.error(t('people_panel.room_admin_failed'));
                }
              }}
            >
              {person.roomAdmin ? <ShieldOff /> : <ShieldCheck />}
              {t(
                person.roomAdmin
                  ? 'people_panel.remove_room_admin'
                  : 'people_panel.make_room_admin'
              )}
            </DropdownMenuItem>
          )}
          {onUntrust && (
            <DropdownMenuItem
              onSelect={() => {
                setMenuOpen(false);
                onUntrust();
              }}
            >
              <BadgeX />
              {t('forget_approval')}
            </DropdownMenuItem>
          )}
          {onMute && person.media.audioEnabled && (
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
                  indicator="end"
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
          {onRemove && (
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
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {onRemove && (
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
      )}
    </>
  );
}
