'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Smartphone } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  APP_REASONS,
  type AppSendResult,
  type AppTarget,
  itemOf,
  readAppTargets,
  sendToApp,
} from './parent-app-api';
import type { AppReport, ParentApp } from './use-parent-app';

const REFUSALS = [
  'preview_stale',
  'guardian_limit',
  'family_unavailable',
  'own_family',
  'not_found',
] as const;

type Reason =
  | (typeof APP_REASONS)[number]
  | (typeof REFUSALS)[number]
  | 'already_sent'
  | 'other_class'
  | 'other';

const reasonOf = (error: string): Reason =>
  [...APP_REASONS, ...REFUSALS].find((value) => value === error) ?? 'other';

const waiting = (target: AppTarget) =>
  target.reason
    ? []
    : target.families.filter(({ state }) => ['new', 'changed'].includes(state));

/** Why the report stays, unless parents already have it from before. */
const standing = ({ families, reason }: AppTarget) =>
  reason === 'too_old' &&
  families.length > 0 &&
  families.every(({ state }) => state === 'sent' || state === 'seen')
    ? null
    : reason;

/** Whether sending the report now would reach a parent. */
export const canReachParent = (target: AppTarget | undefined) =>
  Boolean(target && waiting(target).length > 0);

/** Where one report stands in the parent app. */
export function AppStatus({ target }: { target: AppTarget | undefined }) {
  const t = useTranslations('parent-portal.from_reports');
  if (!target) return null;
  const { families } = target;
  const reason = standing(target);
  const has = families.filter(({ state }) => state !== 'new').length;
  if (reason) return <Badge variant="outline">{t(`short.${reason}`)}</Badge>;
  if (families.some(({ state }) => state === 'changed')) {
    return <Badge variant="warning">{t('status.changed')}</Badge>;
  }
  if (has === 0) return <Badge variant="outline">{t('status.new')}</Badge>;
  if (has < families.length) {
    return (
      <Badge variant="outline">
        {t('status.partly', { sent: has, total: families.length })}
      </Badge>
    );
  }
  const seen = families.every(({ state }) => state === 'seen');
  return (
    <Badge variant="success">{t(seen ? 'status.seen' : 'status.sent')}</Badge>
  );
}

/** Asks to send the ticked rows to the parent app, apart from any email. */
export function SendToApp({
  app,
  chosen,
}: {
  app: ParentApp;
  chosen: AppReport[];
}) {
  const t = useTranslations('parent-portal.from_reports');
  if (!app.on) return null;
  if (app.failed) {
    return (
      <div className="flex flex-wrap items-center gap-2" role="alert">
        <p className="text-destructive text-sm">{t('failed')}</p>
        <Button onClick={() => void app.refresh()} size="sm" variant="outline">
          {t('retry')}
        </Button>
      </div>
    );
  }
  return (
    <Button
      disabled={chosen.length === 0}
      onClick={() => app.ask(chosen)}
      size="sm"
      variant="outline"
    >
      <Smartphone aria-hidden="true" className="size-3.5" />
      {t('send', { count: chosen.length })}
    </Button>
  );
}

/** Who gets the reports and who does not, before anything is sent. */
export function SendToAppDialog({
  app,
  onSent,
}: {
  app: ParentApp;
  onSent?: () => void;
}) {
  if (!app.asking) return null;
  return (
    <ConfirmSend
      onClose={() => app.ask(null)}
      onSent={onSent}
      reports={app.asking}
      wsId={app.wsId}
    />
  );
}

type Held = { reason: Reason; report: AppReport };

function ConfirmSend({
  onClose,
  onSent,
  reports,
  wsId,
}: {
  onClose: () => void;
  onSent?: (() => void) | undefined;
  reports: AppReport[];
  wsId: string;
}) {
  const t = useTranslations('parent-portal.from_reports');
  const client = useQueryClient();
  const status = useQuery({
    gcTime: 0,
    queryFn: () => readAppTargets(wsId, reports.map(itemOf)),
    queryKey: ['parent-app-send', wsId, reports.map(itemOf)],
    staleTime: Number.POSITIVE_INFINITY,
  });
  const [refusedResults, setRefusedResults] = useState<{
    held: Held[];
    sent: number;
  } | null>(null);

  const rows = reports.map((row) => {
    const target = status.data?.find(
      ({ contactId, id }) => id === row.id && contactId === row.contactId
    );
    // Some lists leave names out; staff still need to know whose report it is.
    const report = { ...row, name: row.name ?? target?.childName ?? null };
    return { report, target };
  });
  const ready = rows.flatMap(({ report, target }) =>
    target?.digest && canReachParent(target)
      ? [{ digest: target.digest, report, target }]
      : []
  );
  const held = rows.flatMap(({ report, target }): Held[] =>
    canReachParent(target)
      ? []
      : [
          {
            // No answer means the class is not one of theirs.
            reason: target
              ? (standing(target) ?? 'already_sent')
              : 'other_class',
            report,
          },
        ]
  );
  const parents = new Set(
    ready.flatMap(({ target }) =>
      waiting(target).map(({ verificationId }) => verificationId)
    )
  ).size;

  const send = useMutation({
    mutationFn: () =>
      sendToApp(
        wsId,
        ready.map(({ digest, report }) => ({ ...report, digest }))
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['parent-app', wsId] }),
    onSuccess: (results) => {
      const sent = results.filter((result) => result.sent > 0).length;
      const failures = results.filter(
        (result): result is AppSendResult & { error: string } =>
          result.error !== null
      );
      if (sent > 0) toast.success(t('sent', { count: sent }));
      onSent?.();
      if (failures.length === 0) {
        onClose();
        return;
      }
      setRefusedResults({
        sent,
        held: failures.flatMap(({ contactId, error, id }) => {
          const report = rows.find(
            (row) => row.report.id === id && row.report.contactId === contactId
          )?.report;
          return report ? [{ reason: reasonOf(error), report }] : [];
        }),
      });
    },
  });

  const title = refusedResults
    ? t('sent', { count: refusedResults.sent })
    : status.isPending
      ? t('checking')
      : status.isError
        ? t('failed')
        : ready.length > 0
          ? t('confirm', { count: ready.length, parents })
          : t('nothing');

  return (
    <Dialog onOpenChange={(next) => !next && !send.isPending && onClose()} open>
      <LocalizedDialogContent>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogDescription>
            {t('email_apart')}
            {!refusedResults &&
              ready.some(({ report }) => report.kind === 'report') &&
              ` ${t('with_records')}`}
          </DialogDescription>
        </DialogHeader>
        {status.isSuccess && (
          <div className="max-h-96 space-y-4 overflow-y-auto text-sm">
            {!refusedResults && ready.length > 0 && (
              <section className="space-y-1">
                <h3 className="font-medium">
                  {t('will_send', { count: ready.length })}
                </h3>
                <Names reports={ready.map(({ report }) => report)} />
              </section>
            )}
            <NotSent held={refusedResults?.held ?? held} />
          </div>
        )}
        {send.isError && (
          <p className="text-destructive text-sm" role="alert">
            {t('no_answer')}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={send.isPending}
            onClick={onClose}
            variant={refusedResults ? 'default' : 'ghost'}
          >
            {t('close')}
          </Button>
          {status.isError && (
            <Button onClick={() => void status.refetch()}>{t('retry')}</Button>
          )}
          {!refusedResults && (status.isPending || ready.length > 0) && (
            <Button
              disabled={status.isPending || send.isPending}
              onClick={() => send.mutate()}
            >
              {t(send.isPending ? 'sending' : 'confirm_send', {
                count: ready.length,
              })}
            </Button>
          )}
        </DialogFooter>
      </LocalizedDialogContent>
    </Dialog>
  );
}

/** Reports that stay behind, under the reason each one does. */
function NotSent({ held }: { held: Held[] }) {
  const t = useTranslations('parent-portal.from_reports');
  if (held.length === 0) return null;
  const reasons = [...new Set(held.map(({ reason }) => reason))];
  return (
    <section className="space-y-3">
      <h3 className="font-medium">{t('not_sent', { count: held.length })}</h3>
      <ul className="space-y-3">
        {reasons.map((reason) => (
          <li className="space-y-1" key={reason}>
            <p>{t(`reason.${reason}`)}</p>
            <Names
              reports={held
                .filter((row) => row.reason === reason)
                .map(({ report }) => report)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Names({ reports }: { reports: AppReport[] }) {
  const t = useTranslations('parent-portal');
  return (
    <ul className="text-muted-foreground">
      {reports.map((report) => (
        <li className="wrap-anywhere" key={`${report.id}/${report.contactId}`}>
          {[report.name ?? t('unnamed_child'), report.title]
            .filter(Boolean)
            .join(' · ')}
        </li>
      ))}
    </ul>
  );
}
