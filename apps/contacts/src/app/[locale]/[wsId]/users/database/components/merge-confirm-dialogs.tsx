'use client';

import { AlertTriangle } from '@tuturuuu/icons';
import type {
  CollisionDetail,
  DuplicateCluster,
  DuplicateUser,
} from '@tuturuuu/types/primitives';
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
import { Label } from '@tuturuuu/ui/label';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { cn } from '@tuturuuu/utils/format';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { areLinkedApart, type MergePair } from './duplicate-merge';

interface OpenProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function useUserName() {
  const t = useTranslations('ws-users');
  return (user: DuplicateUser) => user.fullName || t('duplicate_no_name');
}

/** One of the two people, with enough detail to tell namesakes apart. */
function MergePerson({
  user,
  label,
  removed = false,
}: {
  user: DuplicateUser;
  label: string;
  removed?: boolean;
}) {
  const t = useTranslations('ws-users');
  const locale = useLocale();
  const name = useUserName();
  const created = new Date(user.createdAt).toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'min-w-0 space-y-1 rounded-md border p-3',
        removed && 'border-destructive/50 bg-destructive/10'
      )}
    >
      <p
        className={cn(
          'font-medium text-xs',
          removed ? 'text-destructive' : 'text-dynamic-green'
        )}
      >
        {label}
      </p>
      <p className="wrap-anywhere font-medium text-foreground text-sm">
        {name(user)}
      </p>
      <p className="wrap-anywhere text-xs">
        {[user.email, user.phone].filter(Boolean).join(' · ') ||
          t('duplicate_no_contact')}
      </p>
      <p className="text-xs">
        {t('duplicate_created')}: {created}
      </p>
      <p className="text-xs">
        {t(user.isLinked ? 'linked_badge' : 'virtual_badge')}
      </p>
    </div>
  );
}

/** Asks about one merge: exactly one person goes into the person to keep. */
export function MergeConfirmDialog({
  open,
  onOpenChange,
  cluster,
  targetId,
  onConfirm,
}: OpenProps & {
  cluster: DuplicateCluster;
  targetId: string;
  onConfirm: (source: DuplicateUser) => void;
}) {
  const t = useTranslations('ws-users');
  const name = useUserName();
  const [chosenId, setChosenId] = useState('');

  const target = cluster.users.find((user) => user.id === targetId);
  const sources = cluster.users.filter((user) => user.id !== targetId);
  const source = sources.find((user) => user.id === chosenId) ?? sources[0];
  if (!source || !target) return null;
  const linkedApart = areLinkedApart(source, target);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('merge_confirm')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              {sources.length > 1 && (
                <div className="space-y-2">
                  <p>{t('merge_choose_source')}</p>
                  <RadioGroup
                    value={source.id}
                    onValueChange={setChosenId}
                    aria-label={t('merge_choose_source')}
                  >
                    {sources.map((user) => (
                      <div key={user.id} className="flex items-center gap-2">
                        <RadioGroupItem
                          value={user.id}
                          id={`merge-source-${user.id}`}
                        />
                        <Label htmlFor={`merge-source-${user.id}`}>
                          {[name(user), user.email, user.phone]
                            .filter(Boolean)
                            .join(' · ')}
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                <MergePerson user={target} label={t('merge_person_stays')} />
                <MergePerson
                  user={source}
                  label={t('merge_person_deleted')}
                  removed
                />
              </div>
              <p>
                {t('merge_confirm_description', {
                  source: name(source),
                  target: name(target),
                })}
              </p>
              <p>{t('merge_compare_hint')}</p>
              <p>{t('merge_same_person_hint')}</p>
              {(source.referralCount ?? 0) > 0 && (
                <div className="flex items-start gap-2 rounded-md border border-dynamic-orange/30 bg-dynamic-orange/10 p-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-dynamic-orange" />
                  <p className="text-foreground text-sm">
                    {t('merge_referrals_warning', {
                      source: name(source),
                      count: source.referralCount ?? 0,
                    })}
                  </p>
                </div>
              )}
              {linkedApart && (
                <div className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  <p className="text-destructive text-sm">
                    {t('both_linked_warning')}
                  </p>
                </div>
              )}
              <p className="font-medium text-destructive">
                {t('merge_warning')}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => onConfirm(source)}
            variant="destructive"
            disabled={linkedApart}
          >
            {t('merge_users')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Asks about every merge of "Merge all", with the names in each group. */
export function MergeAllConfirmDialog({
  open,
  onOpenChange,
  pairs,
  skipped,
  onConfirm,
}: OpenProps & {
  pairs: MergePair[];
  skipped: number;
  onConfirm: () => void;
}) {
  const t = useTranslations('ws-users');
  const name = useUserName();

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('bulk_merge_confirm')}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              <p>
                {t('bulk_merge_confirm_description', { count: pairs.length })}
              </p>
              {pairs.length > 0 && (
                <ul className="max-h-60 list-inside list-disc space-y-1 overflow-y-auto">
                  {pairs.map(({ clusterId, source, target }) => (
                    <li key={clusterId}>
                      {t('bulk_merge_pair', {
                        source: name(source),
                        target: name(target),
                      })}
                    </li>
                  ))}
                </ul>
              )}
              {skipped > 0 && (
                <p>{t('bulk_merge_skipped', { count: skipped })}</p>
              )}
              <p>{t('merge_same_person_hint')}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} disabled={pairs.length === 0}>
            {t('bulk_merge')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Lists the records that one or more merges removed. */
export function RemovedRecordsDialog({
  open,
  onOpenChange,
  removed,
}: OpenProps & {
  removed: Pick<CollisionDetail, 'table' | 'deleted_count'>[];
}) {
  const t = useTranslations('ws-users');

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center">
            <AlertTriangle className="mr-2 h-5 w-5 text-dynamic-orange" />
            {t('collision_warning_title')}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              <p>{t('collision_warning_description')}</p>
              {removed.length > 0 && (
                <div className="space-y-2">
                  <p className="font-medium text-sm">
                    {t('collision_affected_tables')}:
                  </p>
                  <ul className="list-inside list-disc space-y-1 text-muted-foreground text-sm">
                    {removed.map((detail) => (
                      <li key={detail.table}>
                        <span className="font-mono">{detail.table}</span>:{' '}
                        {t('collision_records_deleted', {
                          count: detail.deleted_count,
                        })}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-muted-foreground text-sm">
                {t('collision_warning_note')}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction onClick={() => onOpenChange(false)}>
            {t('collision_understood')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
