'use client';

import { AlertTriangle } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import type { GuestVerificationActiveOverride } from '@tuturuuu/utils/guest-verification-override';
import { useTranslations } from 'next-intl';

export type GuestVerificationBannerInfo = Pick<
  GuestVerificationActiveOverride,
  'scope' | 'expiresAt'
>;

/**
 * Visible product banner shown whenever Tuturuuu staff temporarily disable
 * guest verification for this room, workspace, or product.
 */
export function GuestVerificationOverrideBanner({
  override,
  className,
}: {
  override: GuestVerificationBannerInfo;
  className?: string;
}) {
  const t = useTranslations('meet.call.guest_join');
  const formattedExpiry = (() => {
    const ms = Date.parse(override.expiresAt);
    if (!Number.isFinite(ms)) return override.expiresAt;
    return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  })();
  const scopeLabel = t(`verification_disabled_scope_${override.scope}`);

  return (
    <Alert
      role="status"
      data-testid="guest-verification-disabled-banner"
      className={[
        'border-dynamic-yellow/40 bg-dynamic-yellow/10 text-foreground',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <AlertTriangle
        aria-hidden="true"
        className="size-4 text-dynamic-yellow"
      />
      <AlertTitle>{t('verification_disabled_banner_title')}</AlertTitle>
      <AlertDescription>
        {t('verification_disabled_banner_description', {
          scope: scopeLabel,
          expiresAt: formattedExpiry,
        })}
      </AlertDescription>
    </Alert>
  );
}
