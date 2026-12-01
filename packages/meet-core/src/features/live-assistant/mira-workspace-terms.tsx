'use client';

import { Captions, ListChecks, NotebookPen } from '@tuturuuu/icons';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useMiraAudience, useSetMiraAudience } from './use-mira-audience';

const link = (href: string) => (text: React.ReactNode) => (
  <a
    className="underline underline-offset-4"
    href={href}
    target="_blank"
    rel="noreferrer"
  >
    {text}
  </a>
);

/**
 * What Mira does in a meeting, what it processes, and the terms the owner
 * accepts with Allow AI.
 */
export function MiraWorkspaceTerms({
  id,
  className,
  terms = true,
}: {
  id?: string;
  className?: string;
  /** False where the workspace terms are already accepted. */
  terms?: boolean;
}) {
  const t = useTranslations('meet.mira_adults');
  const uses = [
    { icon: Captions, label: t('use_transcript') },
    { icon: NotebookPen, label: t('use_notes') },
    { icon: ListChecks, label: t('use_actions') },
  ];
  return (
    <div
      id={id}
      className={cn('grid gap-3 text-muted-foreground text-sm', className)}
    >
      <ul className="grid gap-1.5">
        {uses.map(({ icon: Icon, label }) => (
          <li key={label} className="flex items-center gap-2 text-foreground">
            <Icon aria-hidden className="size-4 shrink-0" />
            {label}
          </li>
        ))}
      </ul>
      <p>{t('processing')}</p>
      {terms && (
        <p>
          {t('effect')}{' '}
          {t.rich('workspace_terms', {
            terms: link('https://tuturuuu.com/terms'),
            ai: link('https://tuturuuu.com/products/ai'),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Who may accept the workspace Mira terms, and the accept action. Acceptance
 * goes through the owner-only Mira setting, which refreshes the meeting AI
 * state so transcription can start without a reload.
 */
export function useMiraWorkspaceTerms(wsId: string | undefined) {
  const t = useTranslations('meet.mira_adults');
  const audience = useMiraAudience(wsId);
  const save = useSetMiraAudience(wsId ?? '', (retry) =>
    toast.error(t('save_failed'), {
      description: t('save_failed_description'),
      action: { label: t('retry'), onClick: retry },
    })
  );
  const state: 'owner' | 'read-only' | 'accepted' | 'unknown' =
    audience.setting?.attested === true
      ? 'accepted'
      : audience.setting
        ? 'owner'
        : audience.readOnly
          ? 'read-only'
          : 'unknown';
  return {
    state,
    /** The caller's role when they may accept: owner, admin or staff. */
    role: audience.role,
    failed: audience.failed,
    retry: audience.retry,
    pending: save.isPending,
    /** Resolves with the saved setting; rejects when the save fails. */
    // The Mira dialog's unticked 18+ box is the person's own confirmation.
    acceptAsync: () =>
      save.mutateAsync({ attested: true, confirmedByCaller: true }),
  };
}
