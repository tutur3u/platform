'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useLocale, useTranslations } from 'next-intl';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import { groupDigits } from './amounts';
import type { ParentPortalPreviewItem } from './api';
import { ExamComment } from './exam-comment';
import { InvoiceDetails } from './invoice-details';
import type { DailyState, InvoiceState, ReportState } from './item-previews';
import { LessonDetails } from './report-lesson';
import { type RecordsVisibility, ReportRecords } from './report-records';

/** One item staff can share, opening to exactly what the family reads. */
export function PreviewItem({
  busy,
  canComment,
  childName,
  daily,
  invoice,
  item,
  labels,
  onChanged,
  onOpen,
  onSelect,
  onWithdraw,
  opened,
  report,
  selectable,
  selected,
  verificationId,
  visibility,
  wsId,
}: {
  busy: boolean;
  canComment: boolean;
  childName: string;
  daily?: DailyState | undefined;
  invoice: InvoiceState | undefined;
  item: ParentPortalPreviewItem;
  /** Other words for the kind and state. A ticked item then stays closed. */
  labels?: { kind: string; state: string };
  onChanged: () => Promise<unknown>;
  onOpen: () => void;
  onSelect: () => void;
  onWithdraw: (releaseId: string) => void;
  opened: boolean;
  report: ReportState | undefined;
  selectable: boolean;
  selected: boolean;
  verificationId: string;
  visibility: RecordsVisibility;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const { release_id: releaseId, release_state: state } = item;
  const label =
    item.kind === 'invoice' && item.amount !== null
      ? t('invoice_line', {
          amount: groupDigits(item.amount, locale),
          paid: groupDigits(item.paid_amount ?? '0', locale),
          currency: item.currency ?? '',
        })
      : (item.title ?? t(`kind.${item.kind}`));
  const group = item.kind === 'invoice' ? 'invoice' : 'records';
  const opens =
    CONTACTS_EDUCATION_EXTRAS &&
    ['report', 'daily', 'invoice'].includes(item.kind) &&
    state !== 'unavailable';
  const graded =
    CONTACTS_EDUCATION_EXTRAS &&
    (item.kind === 'attempt' || item.kind === 'metric') &&
    state !== 'unavailable';
  // Below the row's own line, so a phone gives the preview its full width.
  const details = (report || daily || invoice || graded) && (
    <div className="basis-full space-y-2 sm:pl-7">
      {report && (
        <ReportRecords item={item} state={report} visibility={visibility} />
      )}
      {daily && <DailyPreview state={daily} />}
      {invoice && (
        <InvoiceDetails
          childName={childName}
          item={item}
          selected={selected}
          state={invoice}
        />
      )}
      {graded && (
        <ExamComment
          canEdit={canComment}
          item={{
            ...item,
            kind: item.kind === 'attempt' ? 'attempt' : 'metric',
          }}
          label={label}
          onSaved={onChanged}
          verificationId={verificationId}
          wsId={wsId}
        />
      )}
    </div>
  );
  return (
    <li className="flex flex-wrap items-start gap-3 p-3">
      <Checkbox
        aria-label={t('select_item', { item: label })}
        checked={selected}
        disabled={busy || !selectable}
        onCheckedChange={() => {
          if (!busy) onSelect();
        }}
      />
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="wrap-anywhere font-medium">{label}</p>
          <p className="text-muted-foreground text-xs">
            {labels?.kind ?? t(`kind.${item.kind}`)}
            {item.grade ? ` · ${item.grade}` : ''}
          </p>
          {!CONTACTS_EDUCATION_EXTRAS && item.kind === 'report' && (
            <div className="mt-2 space-y-2 whitespace-pre-wrap wrap-anywhere text-sm">
              {item.result && <p>{item.result}</p>}
              {item.feedback && (
                <div>
                  <p className="font-medium">{t('records.teacher_comment')}</p>
                  <p>{item.feedback}</p>
                </div>
              )}
            </div>
          )}
          {item.kind === 'invoice' && (
            <p className="wrap-anywhere text-muted-foreground text-xs">
              {item.invoice_created_at && (
                <time dateTime={item.invoice_created_at}>
                  {new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    // The centre's calendar day, whatever the viewer's zone.
                    timeZone: 'Asia/Ho_Chi_Minh',
                  }).format(new Date(item.invoice_created_at))}{' '}
                  ·{' '}
                </time>
              )}
              {item.source_id}
            </p>
          )}
          {state === 'unavailable' && (
            <p className="text-muted-foreground text-xs">
              {t('unavailable_hint')}
            </p>
          )}
        </div>
        {CONTACTS_EDUCATION_EXTRAS &&
          state === 'published' &&
          (item.shared_details === 'edited' ||
            item.shared_details === 'missing') && (
            <p className="text-sm text-warning">
              {t(
                item.shared_details === 'edited'
                  ? 'invoice.edited'
                  : 'invoice.missing'
              )}
            </p>
          )}
        {/* Without its own labels, a ticked item always shows its content. */}
        {opens && (labels || !selected) && (
          <Button
            aria-expanded={opened}
            onClick={onOpen}
            size="sm"
            variant="outline"
          >
            {t(`${group}.${opened ? 'hide' : 'show'}`)}
          </Button>
        )}
      </div>
      <Badge
        variant={
          state === 'changed' || state === 'unavailable'
            ? 'destructive'
            : 'outline'
        }
      >
        {labels?.state ?? t(`state.${state}`)}
      </Badge>
      {releaseId &&
      (state === 'published' ||
        state === 'changed' ||
        state === 'unavailable') ? (
        <Button
          aria-label={t('withdraw_item', { item: label })}
          disabled={busy}
          onClick={() => {
            if (!busy) onWithdraw(releaseId);
          }}
          size="sm"
          variant="ghost"
        >
          {t('withdraw')}
        </Button>
      ) : null}
      {details}
    </li>
  );
}

/** A daily report as the family reads it. */
function DailyPreview({ state }: { state: DailyState }) {
  const t = useTranslations('parent-portal');
  if (state.status === 'ready') {
    return (
      <div className="rounded-lg border p-3 text-sm">
        <LessonDetails lesson={state.preview} />
      </div>
    );
  }
  if (state.status === 'loading') {
    return (
      <div
        aria-label={t('records.loading')}
        className="space-y-2 rounded-lg border p-3"
        role="status"
      >
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" role="alert">
      <p className="text-destructive text-sm">{t('daily_failed')}</p>
      <Button onClick={state.retry} size="sm" variant="outline">
        {t('records.retry')}
      </Button>
    </div>
  );
}
