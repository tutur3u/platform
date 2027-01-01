'use client';

import type { CanaryInvitationView } from '@tuturuuu/internal-api/infrastructure';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { changeError, useCanaryChange } from './change';

const BADGE = {
  active: 'success',
  ended: 'secondary',
  invited: 'outline',
} as const;

export function InvitationRow({ person }: { person: CanaryInvitationView }) {
  const t = useTranslations('canary-access');
  const format = useFormatter();
  const [asking, setAsking] = useState(false);
  const change = useCanaryChange(() => setAsking(false));
  const { email, state } = person;
  const action = state === 'ended' ? 'forget' : 'end';
  // Ends are kept to the day, in UTC, as the invited person sees them.
  const date = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: 'medium', timeZone: 'UTC' });

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 md:px-5">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all font-medium text-sm">{email}</span>
          <Badge size="sm" variant={BADGE[state]}>
            {t(`states.${state}`)}
          </Badge>
        </div>
        <p className="text-muted-foreground text-sm">
          {state === 'ended'
            ? t('list.ended', { date: date(person.endedAt ?? person.endsAt) })
            : t('list.ends', { date: date(person.endsAt) })}
        </p>
        {state === 'invited' && (
          <p className="text-muted-foreground text-sm">
            {t('list.accept_until', { date: date(person.openUntil) })}
          </p>
        )}
      </div>
      <Button
        aria-label={t(state === 'ended' ? 'list.delete_for' : 'list.end_for', {
          email,
        })}
        onClick={() => {
          change.reset();
          setAsking(true);
        }}
        size="sm"
        variant={state === 'ended' ? 'outline' : 'destructive'}
      >
        {t(state === 'ended' ? 'list.delete' : 'list.end')}
      </Button>
      <AlertDialog
        onOpenChange={(open) => {
          if (!change.isPending) setAsking(open);
        }}
        open={asking}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              {t(`confirm.${action}_title`, { email })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(`confirm.${action}_description`)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {change.isError && (
            <p className="text-destructive text-sm" role="alert">
              {t(`errors.${changeError(change.error)}`)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>
              {t('cancel')}
            </AlertDialogCancel>
            {/* Not the dialog's closing button: an error has to stay. */}
            <Button
              disabled={change.isPending}
              onClick={() => change.mutate({ action, id: person.id })}
              variant="destructive"
            >
              {t(`confirm.${action}_submit`)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
