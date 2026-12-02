'use client';
import { Check, X } from '@tuturuuu/icons';
import {
  isMeetHostAdmissionOnlyGuest,
  type MeetRealtimeWaitingParticipant,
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
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Badge } from '@tuturuuu/ui/badge';
import { Button, buttonVariants } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { meetParticipantName } from '../lib/participant-identity';
import { personInitial } from '../lib/person-initials';
import { ParticipantGroupHeader } from './participant-group-header';
import { ParticipantIdentityBadge } from './participant-identity-badge';

function ConfirmButton({
  label,
  title,
  description,
  confirm,
  destructive,
  onConfirm,
}: {
  label: ReactNode;
  title: string;
  description: string;
  confirm: string;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  const t = useTranslations('meet.call');
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant={destructive ? 'outline' : 'default'}>
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className={
              destructive
                ? // oxlint-disable-next-line shadcn/require-static-classes -- pin-2c follow-up: design-preserving refactor
                  buttonVariants({ variant: 'destructive' })
                : undefined
            }
            onClick={onConfirm}
          >
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The waiting room for hosts and co-hosts: everyone asking to join, with
 * Admit all and Deny all. Denying everyone asks first; so does admitting
 * everyone during event mode. Admit all skips guests without a proof or a
 * passed check in every room: they are marked for an individual decision.
 */
export function ParticipantsWaitingGroup({
  waiting,
  now,
  event,
  isHost,
  eventExpiresAt,
  bulkRemaining,
  onAdmitAll,
  onDenyAll,
  onDecideAdmission,
}: {
  waiting: MeetRealtimeWaitingParticipant[];
  now: number;
  event: boolean;
  isHost: boolean;
  eventExpiresAt?: number;
  bulkRemaining?: number;
  onAdmitAll?: (confirmedEventExpiresAt?: number) => void;
  onDenyAll?: () => void;
  onDecideAdmission: (userId: string, admit: boolean) => void;
}) {
  const t = useTranslations('meet.call');
  const labels = useLargeRoomLabels();
  const individualOnly = (entry: MeetRealtimeWaitingParticipant) =>
    !!entry.guest &&
    isMeetHostAdmissionOnlyGuest(entry.eventProof, entry.verified);
  const bulkEligibleCount = event
    ? waiting.length
    : waiting.filter(
        (entry) => entry.eventProof === undefined && !individualOnly(entry)
      ).length;

  return (
    <section aria-labelledby="people-group-waiting" className="grid gap-1">
      <ParticipantGroupHeader
        id="people-group-waiting"
        label={t('people_panel.group_waiting')}
        count={waiting.length}
      >
        {onAdmitAll && event && isHost && (
          <ConfirmButton
            label={t('guest_join.event_admit_all')}
            title={t('guest_join.event_admit_all')}
            description={t('guest_join.event_admit_all_description')}
            confirm={t('guest_join.event_admit_all')}
            onConfirm={() => onAdmitAll(eventExpiresAt)}
          />
        )}
        {onAdmitAll && !event && bulkEligibleCount > 0 && (
          <Button size="sm" onClick={() => onAdmitAll()}>
            {labels('admit_all', { count: bulkEligibleCount })}
          </Button>
        )}
        {onDenyAll && (
          <ConfirmButton
            destructive
            label={labels('deny_all', { count: waiting.length })}
            title={t('people_panel.deny_all_title')}
            description={t('people_panel.deny_all_description', {
              count: waiting.length,
            })}
            confirm={labels('deny_all', { count: waiting.length })}
            onConfirm={onDenyAll}
          />
        )}
      </ParticipantGroupHeader>
      {!!bulkRemaining && (
        <p role="status" className="px-2 text-muted-foreground text-xs">
          {t('guest_join.event_waiting_remaining', {
            count: Math.min(bulkRemaining, waiting.length),
          })}
        </p>
      )}
      <ul className="grid gap-0.5">
        {waiting.map((entry) => {
          const name = meetParticipantName(entry.displayName, entry);
          return (
            <li
              key={entry.userId}
              className="flex min-h-12 items-center gap-3 rounded-lg px-2 py-1.5"
            >
              <Avatar className="size-8 shrink-0">
                <AvatarImage src={entry.avatarUrl} alt="" />
                <AvatarFallback>
                  {personInitial(entry.displayName)}
                </AvatarFallback>
              </Avatar>
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-sm">
                <span className="truncate font-medium">{name}</span>
                <ParticipantIdentityBadge participant={entry} />
                {(individualOnly(entry) ||
                  (!event && (entry.eventProof ?? 0) > now)) && (
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  <Badge variant="secondary" className="shrink-0 px-1.5 py-0">
                    {t('guest_join.event_waiting_individual')}
                  </Badge>
                )}
                {entry.unverified && (
                  // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                  <Badge variant="destructive" className="shrink-0 px-1.5 py-0">
                    {t('guest_join.unverified_badge')}
                  </Badge>
                )}
              </span>
              <Button
                aria-label={`${t('admit')}: ${name}`}
                className="size-8 shrink-0 pointer-coarse:size-11"
                onClick={() => onDecideAdmission(entry.userId, true)}
                size="icon"
                type="button"
              >
                <Check className="size-4" />
              </Button>
              <Button
                aria-label={`${t('deny')}: ${name}`}
                className="size-8 shrink-0 pointer-coarse:size-11"
                onClick={() => onDecideAdmission(entry.userId, false)}
                size="icon"
                type="button"
                variant="outline"
              >
                <X className="size-4" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
