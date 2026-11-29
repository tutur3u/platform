'use client';

import {
  Ban,
  BadgeCheck,
  Ellipsis,
  History,
  KeyRound,
  Loader2,
  Pencil,
  Power,
  RefreshCw,
  Star,
} from '@tuturuuu/icons';
import type {
  AiProviderCredentialAction,
  AiProviderCredentialStatus,
  AiProviderCredentialSummary,
} from '@tuturuuu/internal-api/infrastructure';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';

export type CredentialDialogIntent = 'audit' | 'disable' | 'rename' | 'rotate';

const STATUS_VARIANT = {
  active: 'success',
  disabled: 'secondary',
  pending: 'warning',
} as const satisfies Record<AiProviderCredentialStatus, string>;

export function CredentialRow({
  canManage,
  credential,
  isBusy,
  onAction,
  onOpen,
}: {
  canManage: boolean;
  credential: AiProviderCredentialSummary;
  isBusy: boolean;
  onAction: (
    credential: AiProviderCredentialSummary,
    action: AiProviderCredentialAction
  ) => void;
  onOpen: (
    credential: AiProviderCredentialSummary,
    intent: CredentialDialogIntent
  ) => void;
}) {
  const t = useTranslations('ai-providers-admin');
  const format = useFormatter();
  const manageDisabled = !canManage || isBusy;
  const isDisabled = credential.status === 'disabled';
  // Shared menu items keep the menu open on select, so each choice closes it.
  const [menuOpen, setMenuOpen] = useState(false);
  const choose = (run: () => void) => () => {
    setMenuOpen(false);
    run();
  };
  const formatDate = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: 'medium' });

  const meta = [
    credential.lastVerifiedAt
      ? t('meta.verified', { date: formatDate(credential.lastVerifiedAt) })
      : t('meta.never_verified'),
    credential.rotatedAt
      ? t('meta.rotated', { date: formatDate(credential.rotatedAt) })
      : null,
    t('meta.revision', { revision: credential.revision }),
  ].filter(Boolean);

  return (
    <div className="flex items-center gap-3 px-4 py-4 md:px-5">
      <KeyRound
        aria-hidden
        className="h-4 w-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words font-medium text-sm">
            {credential.displayName}
          </span>
          <Badge variant={STATUS_VARIANT[credential.status]}>
            {t(`status.${credential.status}`)}
          </Badge>
          {credential.isDefault && (
            <Badge variant="outline">
              <Star aria-hidden />
              {t('status.default')}
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground text-sm">{meta.join(' · ')}</p>
      </div>
      {isBusy && (
        <Loader2
          aria-label={t('actions.working')}
          className="h-4 w-4 shrink-0 animate-spin text-muted-foreground"
          role="img"
        />
      )}
      <Button
        disabled={manageDisabled || isDisabled}
        onClick={() => onAction(credential, 'verify')}
        size="sm"
        variant="outline"
      >
        <BadgeCheck className="h-4 w-4" />
        <span className="sr-only sm:not-sr-only">{t('actions.verify')}</span>
      </Button>
      <DropdownMenu modal={false} onOpenChange={setMenuOpen} open={menuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={t('actions.menu', { name: credential.displayName })}
            size="icon"
            variant="ghost"
          >
            <Ellipsis className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={
              manageDisabled ||
              credential.isDefault ||
              credential.status !== 'active'
            }
            onSelect={choose(() => onAction(credential, 'default'))}
          >
            <Star className="h-4 w-4" />
            {t('actions.make_default')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={manageDisabled}
            onSelect={choose(() => onOpen(credential, 'rename'))}
          >
            <Pencil className="h-4 w-4" />
            {t('actions.rename')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={manageDisabled || isDisabled}
            onSelect={choose(() => onOpen(credential, 'rotate'))}
          >
            <RefreshCw className="h-4 w-4" />
            {t('actions.rotate')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={choose(() => onOpen(credential, 'audit'))}
          >
            <History className="h-4 w-4" />
            {t('actions.audit')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {isDisabled ? (
            <DropdownMenuItem
              disabled={manageDisabled}
              onSelect={choose(() => onAction(credential, 'enable'))}
            >
              <Power className="h-4 w-4" />
              {t('actions.enable')}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={manageDisabled}
              onSelect={choose(() => onOpen(credential, 'disable'))}
              variant="destructive"
            >
              <Ban className="h-4 w-4" />
              {t('actions.disable')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
