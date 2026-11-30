'use client';

import { Check } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';

/**
 * The live-class Meet permission, shown on the same confirmation as the
 * account link so one Continue approves both.
 */
export function AccountLinkLiveClassConsent({ appName }: { appName: string }) {
  const t = useTranslations('login');
  const items = [
    t('account_link_live_class_create'),
    t('account_link_live_class_open'),
    t('account_link_live_class_presence'),
  ];
  return (
    <section
      className="flex flex-col gap-1.5 rounded-2xl border bg-background/60 p-3 text-left"
      data-testid="account-link-live-class"
    >
      <h2 className="font-semibold text-sm">
        {t('account_link_live_class_title', { app: appName })}
      </h2>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li className="flex items-start gap-2.5 py-1 text-sm" key={item}>
            <span
              aria-hidden
              className="grid size-5 shrink-0 place-items-center rounded-full bg-success/10 text-success"
            >
              <Check className="size-3.5" />
            </span>
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        {t('account_link_live_class_limits', { app: appName })}
      </p>
    </section>
  );
}
