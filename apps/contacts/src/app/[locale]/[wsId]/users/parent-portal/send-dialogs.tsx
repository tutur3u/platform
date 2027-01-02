'use client';

import { CircleCheck, TriangleAlert } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import type { ClassFamily } from './class-api';
import { Details } from './invoice-details';
import { Records, ReportText } from './report-records';
import { itemKey, GROUPS, type Held, type SendPlan } from './class-model';

export type SendOutcome = {
  classIds: string[];
  /** How many items reached a parent. */
  sent: number;
  /** Those the family could not read before, to take back in one step. */
  added: { verificationId: string; releaseId: string; version: string }[];
  parents: number;
  failed: { family: ClassFamily; error: string }[];
  held: Held[];
};

// Refusals the server names; anything else reads as a plain failure.
const REFUSALS = [
  'preview_stale',
  'guardian_limit',
  'family_unavailable',
  'own_family',
  'not_found',
  'unknown',
] as const;

const refusalOf = (error: string) =>
  REFUSALS.find((value) => value === error) ?? 'other';

/** One question before anything is sent. */
export function ConfirmDialog({
  children,
  confirm,
  description,
  destructive,
  disabled,
  onClose,
  onConfirm,
  open,
  pending,
  title,
}: {
  children?: ReactNode;
  confirm: string;
  description?: string;
  destructive?: boolean;
  disabled?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
  pending: boolean;
  title: string;
}) {
  const t = useTranslations('parent-portal');
  return (
    <Dialog onOpenChange={(next) => !next && !pending && onClose()} open={open}>
      <LocalizedDialogContent
        {...(!description && { 'aria-describedby': undefined })}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button disabled={pending} onClick={onClose} variant="ghost">
            {t('cancel')}
          </Button>
          <Button
            disabled={pending || disabled}
            onClick={onConfirm}
            variant={destructive ? 'destructive' : 'default'}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    </Dialog>
  );
}

/** Asks what to do with the unsaved changes of a draft before leaving it. */
export function LeaveDialog({
  canSave = true,
  onClose,
  onDiscard,
  onSave,
  pending,
}: {
  canSave?: boolean;
  onClose: () => void;
  onDiscard: () => void;
  onSave: () => void;
  pending: boolean;
}) {
  const t = useTranslations('parent-portal');
  return (
    <Dialog onOpenChange={(next) => !next && !pending && onClose()} open>
      <LocalizedDialogContent>
        <DialogHeader>
          <DialogTitle>{t('messages.leave_title')}</DialogTitle>
          <DialogDescription>{t('messages.leave_hint')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={pending} onClick={onDiscard} variant="ghost">
            {t('messages.discard')}
          </Button>
          <Button disabled={pending || !canSave} onClick={onSave}>
            {t(pending ? 'messages.saving' : 'messages.save')}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    </Dialog>
  );
}

/** Who gets what, and who does not, before one press sends it all. */
export function SendDialog({
  canViewPosts,
  done,
  filtered,
  onClose,
  onConfirm,
  open,
  pending,
  plan,
  title,
}: {
  /** Without it, a report's class records come without lessons. */
  canViewPosts: boolean;
  /** Families answered so far. */
  done: number;
  filtered: boolean;
  onClose: () => void;
  onConfirm: (attachments: Set<string>) => void;
  open: boolean;
  pending: boolean;
  plan: SendPlan;
  title: string;
}) {
  const t = useTranslations('parent-portal.by_class');
  // A report goes with its class records unless staff leave them out. An
  // invoice's details wait for a look, as a family may already read others.
  const [attachments, setAttachments] = useState(
    () =>
      new Set(
        plan.families.flatMap(({ family, items }) =>
          items
            .filter((item) => item.kind === 'report' && item.attachmentDigest)
            .map((item) => itemKey(family, item))
        )
      )
  );
  const needsConfirmation = plan.families.some(({ family, items }) =>
    items.some(
      (item) =>
        item.kind === 'invoice' &&
        item.release_state === 'published' &&
        !attachments.has(itemKey(family, item))
    )
  );
  return (
    <ConfirmDialog
      confirm={
        pending
          ? t('sending', { done, total: plan.families.length })
          : t('send_items', { count: plan.total })
      }
      onClose={onClose}
      disabled={needsConfirmation}
      onConfirm={() => onConfirm(attachments)}
      open={open}
      pending={pending}
      title={title}
      {...(filtered && { description: t('filtered') })}
    >
      <dl className="space-y-2 border-y py-3 text-sm">
        {GROUPS.filter((group) => plan.counts[group] > 0).map((group) => (
          <div className="flex justify-between gap-3" key={group}>
            <dt>{t(`group.${group}`)}</dt>
            <dd className="font-medium tabular-nums">{plan.counts[group]}</dd>
          </div>
        ))}
      </dl>
      <div className="max-h-64 space-y-3 overflow-y-auto">
        {plan.families.flatMap(({ family, items }) =>
          items.map((item) => {
            const key = itemKey(family, item);
            const copy = item.attachment;
            return (
              <section key={key} className="space-y-2 text-sm">
                <p>
                  {family.childName} · {family.parentName} · {item.title}{' '}
                  {item.grade} {item.kind !== 'report' && item.feedback}
                </p>
                {item.kind === 'report' && <ReportText item={item} />}
                {copy && item.attachmentDigest && (
                  <>
                    {'lines' in copy ? (
                      <Details
                        childName={family.childName ?? ''}
                        invoice={{
                          ...copy,
                          amount: item.amount ?? '0',
                          paidAmount: item.paid_amount ?? '0',
                          currency: item.currency ?? '',
                        }}
                      />
                    ) : (
                      <Records
                        records={copy}
                        visibility={{
                          canViewAttendance: copy.attendance !== null,
                          canViewPosts,
                          canViewScores: false,
                        }}
                      />
                    )}
                    <label>
                      <input
                        type="checkbox"
                        disabled={pending}
                        checked={attachments.has(key)}
                        onChange={(event) => {
                          const next = new Set(attachments);
                          if (event.target.checked) next.add(key);
                          else next.delete(key);
                          setAttachments(next);
                        }}
                      />{' '}
                      {t('include_details')}
                    </label>
                  </>
                )}
              </section>
            );
          })
        )}
      </div>
      {needsConfirmation && <p role="status">{t('confirm_details')}</p>}
      <HeldList held={plan.held} />
    </ConfirmDialog>
  );
}

function HeldList({ held }: { held: Held[] }) {
  const t = useTranslations('parent-portal');
  if (held.length === 0) return null;
  return (
    <div className="space-y-2 text-sm">
      <p className="font-medium">{t('by_class.held_title')}</p>
      <ul className="max-h-48 space-y-1 overflow-y-auto text-muted-foreground">
        {held.map(({ count, family, reason }) => (
          <li
            className="wrap-anywhere"
            key={`${family.linkId ?? family.contactId}/${reason}`}
          >
            {t('by_class.held_line', {
              name: family.childName ?? t('unnamed_child'),
              reason: t(`by_class.reason.${reason}`, { count }),
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the last send did, with one step to take it back. */
export function SendResultNote({
  onUndo,
  outcome,
  undoing,
}: {
  onUndo: () => void;
  outcome: SendOutcome;
  undoing: boolean;
}) {
  const t = useTranslations('parent-portal');
  const [listing, setListing] = useState(false);
  const { added, failed, held, parents, sent } = outcome;
  const Icon = failed.length > 0 ? TriangleAlert : CircleCheck;
  return (
    <div
      className={`space-y-3 rounded-lg border p-4 text-sm ${failed.length > 0 ? 'border-warning' : 'border-success'}`}
      role="status"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Icon
          className={`size-4 shrink-0 ${failed.length > 0 ? 'text-warning' : 'text-success'}`}
        />
        <p className="font-medium">
          {t('by_class.result', { count: sent, parents })}
        </p>
        <div className="ml-auto flex flex-wrap gap-2">
          {held.length > 0 && (
            <Button
              aria-expanded={listing}
              onClick={() => setListing(!listing)}
              size="sm"
              variant="ghost"
            >
              {t(listing ? 'by_class.hide_held' : 'by_class.show_held')}
            </Button>
          )}
          {added.length > 0 && (
            <Button
              disabled={undoing}
              onClick={onUndo}
              size="sm"
              variant="outline"
            >
              {t('by_class.undo')}
            </Button>
          )}
        </div>
      </div>
      {failed.length > 0 && (
        <ul className="space-y-1">
          {failed.map(({ error, family }) => (
            <li className="wrap-anywhere" key={family.verificationId}>
              {t('by_class.held_line', {
                name: family.childName ?? t('unnamed_child'),
                reason: t(`by_class.refusal.${refusalOf(error)}`),
              })}
            </li>
          ))}
        </ul>
      )}
      {listing && <HeldList held={held} />}
    </div>
  );
}
