'use client';

import { useMutation } from '@tanstack/react-query';
import {
  acceptTulearnParentLink,
  type TulearnParentPendingLink,
} from '@tuturuuu/internal-api/tulearn';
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
import { Button } from '@tuturuuu/ui/button';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link, useRouter } from '@/i18n/navigation';

export type ParentPendingLinksState =
  | { kind: 'error' }
  | { kind: 'empty' }
  | { kind: 'ready'; links: TulearnParentPendingLink[] };

type LinkState =
  | { kind: 'idle' }
  | { kind: 'unverifiable' }
  | { kind: 'accepting' }
  | { kind: 'accepted' }
  | { kind: 'session-expired' }
  | { kind: 'failed'; reason: 'failed' | 'unavailable' };

function getErrorStatus(error: unknown) {
  return typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
    ? error.status
    : null;
}

function failureReason(error: unknown): 'failed' | 'unavailable' {
  // 404 and 409 mean the link was withdrawn, already settled or re-linked.
  const status = getErrorStatus(error);
  return status === 404 || status === 409 ? 'unavailable' : 'failed';
}

function PendingLinkRow({ link }: { link: TulearnParentPendingLink }) {
  const t = useTranslations('parentLinks');
  const format = useFormatter();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const accept = useMutation({
    mutationFn: () => acceptTulearnParentLink(link.workspaceId, link.id),
    onError: (error) => {
      if (getErrorStatus(error) === 401) {
        router.replace('/login?next=/parent-links&refresh=1');
      }
    },
  });

  const state: LinkState = !link.verifiable
    ? { kind: 'unverifiable' }
    : accept.isPending
      ? { kind: 'accepting' }
      : accept.isSuccess
        ? { kind: 'accepted' }
        : accept.isError
          ? getErrorStatus(accept.error) === 401
            ? { kind: 'session-expired' }
            : { kind: 'failed', reason: failureReason(accept.error) }
          : { kind: 'idle' };

  const learner = link.learnerName ?? t('unnamedLearner');
  const school = link.workspaceName ?? t('unnamedSchool');

  function renderAction() {
    switch (state.kind) {
      case 'unverifiable':
      case 'session-expired':
        return null;
      case 'accepted':
        return (
          <Link
            className="inline-flex h-10 items-center justify-center rounded-lg border border-border bg-primary px-4 font-semibold text-primary-foreground"
            href={`/${encodeURIComponent(link.workspaceId)}`}
          >
            {t('open')}
          </Link>
        );
      case 'accepting':
        return (
          <Button className="h-10" disabled>
            {t('accepting')}
          </Button>
        );
      case 'failed':
        return state.reason === 'failed' ? (
          <Button
            className="h-10"
            onClick={() => setConfirming(true)}
            variant="outline"
          >
            {t('retry')}
          </Button>
        ) : null;
      case 'idle':
        return (
          <Button className="h-10" onClick={() => setConfirming(true)}>
            {t('review')}
          </Button>
        );
      default: {
        const unreachable: never = state;
        return unreachable;
      }
    }
  }

  function renderStatus() {
    switch (state.kind) {
      case 'unverifiable':
        return (
          <p className="text-muted-foreground text-sm">{t('unverifiable')}</p>
        );
      case 'accepted':
        return (
          <p className="text-sm" role="status">
            {t('accepted')}
          </p>
        );
      case 'failed':
        return (
          <p className="text-destructive text-sm" role="alert">
            {t(state.reason)}
          </p>
        );
      case 'accepting':
      case 'session-expired':
      case 'idle':
        return null;
      default: {
        const unreachable: never = state;
        return unreachable;
      }
    }
  }

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="truncate font-semibold">{learner}</p>
        <p className="truncate text-muted-foreground text-sm">
          {t('from', {
            date: format.dateTime(new Date(link.createdAt), {
              dateStyle: 'medium',
            }),
            school,
          })}
        </p>
        {renderStatus()}
      </div>
      <div className="shrink-0">{renderAction()}</div>
      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('confirmTitle', { learner })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirmDescription', { learner, school })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => accept.mutate()}>
              {t('confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export function ParentPendingLinks({
  state,
}: {
  state: ParentPendingLinksState;
}) {
  const t = useTranslations('parentLinks');
  const router = useRouter();

  function renderBody() {
    switch (state.kind) {
      case 'error':
        return (
          <div className="space-y-4 p-6 text-center">
            <p className="text-destructive" role="alert">
              {t('loadFailed')}
            </p>
            <Button onClick={() => router.refresh()} variant="outline">
              {t('retry')}
            </Button>
          </div>
        );
      case 'empty':
        return (
          <p className="p-6 text-center text-muted-foreground">{t('empty')}</p>
        );
      case 'ready':
        return (
          <ul className="divide-y divide-border">
            {state.links.map((link) => (
              <PendingLinkRow key={link.id} link={link} />
            ))}
          </ul>
        );
      default: {
        const unreachable: never = state;
        return unreachable;
      }
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-root-background p-4 sm:p-6">
      <section className="w-full max-w-xl space-y-4">
        <div className="space-y-2">
          <h1 className="font-semibold text-3xl tracking-normal">
            {t('title')}
          </h1>
          <p className="text-muted-foreground leading-7">{t('description')}</p>
        </div>
        <div className="rounded-lg border border-border bg-background">
          {renderBody()}
        </div>
      </section>
    </div>
  );
}
