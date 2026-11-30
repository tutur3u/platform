'use client';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import {
  type AiCreditGrantLimits,
  isUsableGrantLimits,
  toCanonicalCreditAmount,
} from '@/lib/ai-credit-grants/config';
import type { AiCreditGrantErrorCode } from '@/lib/ai-credit-grants/service';
import { grantWorkspaceAiCreditsAction } from './actions';
import { type GrantFormTarget, GrantRecipient } from './grant-recipient';
import {
  canSubmitGrant,
  type GrantDraft,
  grantFormReducer,
  initialGrantState,
} from './grant-state';

export function GrantForm({
  workspace,
  limits,
  periodEnd,
  tier,
  recipient,
  target,
}: {
  workspace: { id: string; name: string | null };
  limits: AiCreditGrantLimits;
  periodEnd: string;
  tier: string | null;
  /** The balance that receives the grant, shown before the confirm. */
  recipient: string | null;
  target: GrantFormTarget;
}) {
  const t = useTranslations('ai-credit-grants');
  const format = useFormatter();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [state, setState] = useState(initialGrantState);
  const [draft, setDraft] = useState<GrantDraft>({ amount: '', reason: '' });
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [typed, setTyped] = useState('');

  const limitsUsable = isUsableGrantLimits(limits);
  const amount = Number(draft.amount);
  // At most 4 decimal places, the precision the ledger stores.
  const amountValid =
    toCanonicalCreditAmount(draft.amount) !== null &&
    amount <= limits.maxAmount;
  const reasonValid = draft.reason.trim().length >= 3;
  const large = amountValid && amount > limits.confirmAmount;
  const expires = format.dateTime(new Date(periodEnd), { dateStyle: 'medium' });
  const credits = (value: number) =>
    format.number(value, { maximumFractionDigits: 4 });
  const busy = state.kind === 'submitting';
  const memberId =
    target.kind === 'member' && !target.missing ? target.selectedId : null;
  // A FREE-tier grant needs a resolved member; never fall back silently.
  const blocked =
    !limitsUsable ||
    (target.kind === 'member' && memberId === null) ||
    (target.kind === 'workspace' && target.memberConflict);
  // A different recipient is a different grant, so it gets a new request id.
  const [requestMember, setRequestMember] = useState(memberId);
  if (requestMember !== memberId) {
    setRequestMember(memberId);
    setRequestId(crypto.randomUUID());
  }

  const edit = (patch: Partial<GrantDraft>) => {
    // A changed grant is a new request; an unchanged retry keeps its id.
    setRequestId(crypto.randomUUID());
    setDraft((current) => ({ ...current, ...patch }));
    setState((current) => grantFormReducer(current, { type: 'edit' }));
  };

  const sendable = canSubmitGrant({
    amountValid,
    reasonValid,
    blocked,
    large,
    amount: draft.amount,
    typed,
  });

  const submit = () => {
    // Re-checked at the final step: the target may have changed while the
    // confirmation was open.
    if (!sendable) return;
    setState((current) => grantFormReducer(current, { type: 'submit' }));
    startTransition(async () => {
      const result = await grantWorkspaceAiCreditsAction({
        requestId,
        wsId: workspace.id,
        // The decimal string as typed, validated before any float conversion.
        amount: draft.amount.trim(),
        reason: draft.reason.trim(),
        ...(memberId ? { memberId } : {}),
        confirmLarge: large,
      }).catch(() => ({ status: 'error' as const, code: 'failed' as const }));
      if (result.status === 'granted') {
        setState((current) =>
          grantFormReducer(current, {
            type: 'granted',
            amount: result.grant.amount,
            replayed: result.replayed,
          })
        );
        setDraft({ amount: '', reason: '' });
        setRequestId(crypto.randomUUID());
        setTyped('');
        router.refresh();
      } else {
        setState((current) =>
          grantFormReducer(current, { type: 'failed', code: result.code })
        );
      }
    });
  };

  const errorText = (code: AiCreditGrantErrorCode) => t(`errors.${code}`);

  return (
    <SettingsSection
      title={t('grant_title')}
      description={t('expiry_note', { date: expires })}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (amountValid && reasonValid && !blocked) {
            setTyped('');
            setState((current) =>
              grantFormReducer(current, { type: 'review' })
            );
          }
        }}
      >
        <SettingsSectionBlock>
          <div className="space-y-4">
            <GrantRecipient
              tier={tier}
              recipient={recipient}
              target={target}
              disabled={busy}
            />
            <div className="space-y-2">
              <Label htmlFor="ai-credit-grant-amount">
                {t('amount_label')}
              </Label>
              <Input
                id="ai-credit-grant-amount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.0001"
                max={limitsUsable ? limits.maxAmount : undefined}
                value={draft.amount}
                disabled={busy || blocked}
                placeholder={t('amount_placeholder')}
                aria-describedby="ai-credit-grant-amount-hint"
                onChange={(event) => edit({ amount: event.target.value })}
              />
              {limitsUsable && (
                <p
                  id="ai-credit-grant-amount-hint"
                  className="text-muted-foreground text-xs"
                >
                  {t('cap_note', {
                    max: credits(limits.maxAmount),
                    confirm: credits(limits.confirmAmount),
                  })}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="ai-credit-grant-reason">
                {t('reason_label')}
              </Label>
              <Textarea
                id="ai-credit-grant-reason"
                value={draft.reason}
                maxLength={500}
                rows={3}
                disabled={busy || blocked}
                placeholder={t('reason_placeholder')}
                onChange={(event) => edit({ reason: event.target.value })}
              />
            </div>
          </div>
        </SettingsSectionBlock>
        {!limitsUsable ? (
          <SettingsSectionMessage tone="error" role="alert">
            {t('errors.unavailable_limits')}
          </SettingsSectionMessage>
        ) : target.kind === 'member' && memberId === null && !target.missing ? (
          <SettingsSectionMessage tone="muted">
            {t('member_none_note')}
          </SettingsSectionMessage>
        ) : blocked ? null : state.kind === 'error' ? (
          <SettingsSectionMessage tone="error" role="alert">
            {errorText(state.code)}
          </SettingsSectionMessage>
        ) : state.kind === 'granted' ? (
          <SettingsSectionMessage role="alert">
            {state.replayed
              ? t('replayed')
              : t('granted', { amount: credits(state.amount) })}
          </SettingsSectionMessage>
        ) : null}
        <SettingsSectionFooter>
          <Button
            type="submit"
            disabled={!amountValid || !reasonValid || busy || blocked}
          >
            {busy ? t('grant_pending') : t('grant_submit')}
          </Button>
        </SettingsSectionFooter>
      </form>

      <AlertDialog
        open={state.kind === 'confirming'}
        onOpenChange={(open) => {
          if (!open)
            setState((current) =>
              grantFormReducer(current, { type: 'cancel' })
            );
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirm_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirm_description', {
                amount: amountValid ? credits(amount) : '',
                workspace: workspace.name ?? workspace.id,
                date: expires,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('tier_label')}</dt>
            <dd className="font-medium">{tier ?? t('tier_unknown')}</dd>
            <dt className="text-muted-foreground">{t('recipient_label')}</dt>
            <dd className="break-words font-medium">
              {recipient ?? t('recipient_none')}
            </dd>
          </dl>
          <p className="break-words rounded-md bg-muted px-3 py-2 text-sm">
            {draft.reason.trim()}
          </p>
          {large && (
            <div className="space-y-2">
              <Label htmlFor="ai-credit-grant-confirm">
                {t('confirm_large_label', { amount: draft.amount.trim() })}
              </Label>
              <Input
                id="ai-credit-grant-confirm"
                value={typed}
                autoComplete="off"
                placeholder={t('confirm_large_placeholder')}
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <Button type="button" disabled={!sendable || busy} onClick={submit}>
              {t('confirm_action')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
