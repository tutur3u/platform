'use client';

import type { WebAccountSummary } from '@tuturuuu/internal-api/auth';
import { Button } from '@tuturuuu/ui/button';
import { LogoutAllButton } from '@tuturuuu/ui/custom/logout-all-button';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAccountSwitcher } from '@/context/account-switcher-context';
import { CoBrandRow } from './continue-card-parts';
import {
  ConfirmationCard,
  StoredAccountSwitchList,
} from './internal-app-account-confirmation-parts';

/**
 * Lets a device with saved Tuturuuu accounts pick one before any provider
 * redirect. "Use another account" is the only path to the hinted provider.
 */
export function SavedAccountChooser({
  accounts,
  appName,
  onSwitchAccount,
  onUseAnotherAccount,
  switchingAccountId,
}: {
  accounts: WebAccountSummary[];
  /** The requesting app, when the sign-in returns to one. */
  appName: string | null;
  onSwitchAccount: (accountId: string) => void;
  onUseAnotherAccount: () => void;
  switchingAccountId: string | null;
}) {
  const t = useTranslations();
  const { logoutAll, isLoading } = useAccountSwitcher();
  const disabled = switchingAccountId !== null || isLoading;

  return (
    <ConfirmationCard>
      {appName ? <CoBrandRow /> : null}
      <div className="flex flex-col gap-1.5 text-center">
        <h2 className="text-balance font-extrabold text-2xl tracking-[-0.02em]">
          {accounts.length
            ? t('login.choose_account_title')
            : t('account_switcher.no_accounts_found')}
        </h2>
        {appName ? (
          <p className="text-balance text-muted-foreground text-sm">
            {t('login.choose_account_for_app', { app: appName })}
          </p>
        ) : null}
      </div>

      <StoredAccountSwitchList
        accounts={accounts}
        disabled={disabled}
        fallbackAccountName={t('login.unknown_account')}
        onSwitchAccount={onSwitchAccount}
        separatorLabel={null}
        switchingAccountId={switchingAccountId}
      />

      <Button
        className="h-12 w-full font-bold"
        disabled={disabled}
        onClick={onUseAnotherAccount}
        type="button"
        variant="outline"
      >
        {t('login.use_another_account')}
      </Button>
      <LogoutAllButton
        logoutAll={logoutAll}
        disabled={disabled}
        savedAccounts
        hideTrigger={!accounts.length}
      />
    </ConfirmationCard>
  );
}

function deviceLabel(email: string | null | undefined, fallback: string) {
  if (!email || email.length > 254) return fallback;
  const [local, domain, extra] = email.split('@');
  if (
    !local ||
    !domain ||
    extra !== undefined ||
    !/^[a-z0-9][a-z0-9_+.-]{0,63}$/iu.test(local) ||
    local.includes('..') ||
    local.endsWith('.') ||
    !domain.includes('.') ||
    !domain
      .split('.')
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))
  )
    return fallback;
  return `${local[0]}•••@${domain}`;
}

// Keep normal sign-in available while the device list loads or changes.
export function DeviceList({ disabled }: { disabled: boolean }) {
  const t = useTranslations();
  const search = useSearchParams();
  const { accounts, isLoading, logoutAll } = useAccountSwitcher();
  if (
    search.get('multiAccount') === 'true' ||
    search.has('provider') ||
    search.has('returnUrl')
  )
    return null;

  return (
    <div className="space-y-2 text-center">
      <ul className="text-muted-foreground text-sm">
        {accounts.map(({ id, email }) => (
          <li key={id} className="break-words">
            {deviceLabel(email, t('login.unknown_account'))}
          </li>
        ))}
      </ul>
      <LogoutAllButton
        logoutAll={logoutAll}
        disabled={disabled || isLoading}
        savedAccounts
        hideTrigger={!accounts.length}
      />
    </div>
  );
}
