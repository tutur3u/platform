import { Coins, History, List } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import { getFormatter, getTranslations } from 'next-intl/server';
import type {
  LedgerEntry,
  WorkspaceCreditBalance,
  WorkspaceOption,
} from '@/lib/ai-credit-grants/server';
import {
  type AiCreditGrantHistory,
  remainingCredits,
} from '@/lib/ai-credit-grants/service';

const LEDGER_TYPES = [
  'deduction',
  'allocation',
  'bonus',
  'refund',
  'adjustment',
] as const;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-lg tabular-nums">{value}</dd>
    </div>
  );
}

export async function BalanceSection({
  workspace,
  balance,
  tier,
  recipient,
}: {
  workspace: WorkspaceOption;
  balance: WorkspaceCreditBalance | null;
  tier: string | null;
  /** The balance a grant lands in, e.g. the workspace or a named member. */
  recipient: string | null;
}) {
  const t = await getTranslations('ai-credit-grants');
  const format = await getFormatter();
  const credits = (value: number) =>
    format.number(value, { maximumFractionDigits: 2 });

  return (
    <SettingsSection
      title={workspace.name ?? workspace.id}
      description={
        [
          recipient,
          balance
            ? t('period_ends', {
                date: format.dateTime(new Date(balance.period_end), {
                  dateStyle: 'medium',
                }),
              })
            : null,
        ]
          .filter(Boolean)
          .join(' · ') || undefined
      }
      action={tier ? <Badge variant="secondary">{tier}</Badge> : undefined}
    >
      {balance ? (
        <SettingsSectionBlock>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat
              label={t('allocated')}
              value={credits(balance.total_allocated)}
            />
            <Stat label={t('bonus')} value={credits(balance.bonus_credits)} />
            <Stat label={t('used')} value={credits(balance.total_used)} />
            <Stat
              label={t('remaining')}
              value={credits(remainingCredits(balance))}
            />
          </dl>
        </SettingsSectionBlock>
      ) : (
        <SettingsSectionMessage tone="muted">
          {t('no_balance')}
        </SettingsSectionMessage>
      )}
    </SettingsSection>
  );
}

export async function LedgerSection({ entries }: { entries: LedgerEntry[] }) {
  const t = await getTranslations('ai-credit-grants');
  const format = await getFormatter();

  return (
    <SettingsSection title={t('ledger_title')}>
      {entries.length === 0 ? (
        <Empty compact icon={List} title={t('ledger_empty')} />
      ) : (
        <ul className="divide-y divide-border">
          {entries.map((entry) => {
            const type = (LEDGER_TYPES as readonly string[]).includes(
              entry.transaction_type
            )
              ? t(
                  `types.${entry.transaction_type as (typeof LEDGER_TYPES)[number]}`
                )
              : entry.transaction_type;
            const sign = entry.transaction_type === 'deduction' ? '−' : '+';
            return (
              <li
                key={entry.id}
                className="flex items-start justify-between gap-4 px-4 py-3 md:px-5"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium text-sm">{type}</p>
                  <p className="truncate text-muted-foreground text-xs">
                    {entry.reason ?? entry.feature ?? ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-medium text-sm tabular-nums">
                    {sign}
                    {format.number(Math.abs(entry.amount), {
                      maximumFractionDigits: 4,
                    })}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {format.dateTime(new Date(entry.created_at), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsSection>
  );
}

export async function GrantHistorySection({
  history,
  actorNames,
  scoped,
}: {
  history: AiCreditGrantHistory;
  actorNames: Map<string, string>;
  scoped: boolean;
}) {
  const t = await getTranslations('ai-credit-grants');
  const format = await getFormatter();

  return (
    <SettingsSection
      title={scoped ? t('history_title') : t('history_recent_title')}
    >
      {history.status === 'unavailable' ? (
        <SettingsSectionMessage tone="muted">
          {t('history_unavailable')}
        </SettingsSectionMessage>
      ) : history.status === 'error' ? (
        <SettingsSectionMessage tone="error" role="alert">
          {t('history_error')}
        </SettingsSectionMessage>
      ) : history.grants.length === 0 ? (
        <Empty compact icon={History} title={t('history_empty')} />
      ) : (
        <ul className="divide-y divide-border">
          {history.grants.map((grant) => (
            <li
              key={grant.id}
              className="flex items-start justify-between gap-4 px-4 py-3 md:px-5"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="flex items-center gap-1.5 font-medium text-sm">
                  <Coins className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="tabular-nums">
                    +{format.number(grant.amount, { maximumFractionDigits: 4 })}
                  </span>
                </p>
                <p className="break-words text-sm">{grant.reason}</p>
                <p className="text-muted-foreground text-xs">
                  {t('granted_by', {
                    name: actorNames.get(grant.granted_by) ?? grant.granted_by,
                  })}
                  {grant.user_id &&
                    ` · ${t('recipient_member', {
                      name: actorNames.get(grant.user_id) ?? grant.user_id,
                    })}`}
                  {!scoped && grant.ws_id && ` · ${grant.ws_id}`}
                </p>
              </div>
              <div className="shrink-0 text-right text-muted-foreground text-xs">
                <p>
                  {format.dateTime(new Date(grant.created_at), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </p>
                <p>
                  {t('expires', {
                    date: format.dateTime(new Date(grant.period_end), {
                      dateStyle: 'medium',
                    }),
                  })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
