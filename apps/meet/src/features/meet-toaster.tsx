'use client';

import { Toaster } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';

export interface MeetToasterLabels {
  /** Accessible name of each toast's close button. */
  close: string;
  /** Accessible name of the notification region. */
  region: string;
}

/**
 * Meet's toasts sit above the call control bar and the floating app dock, so
 * a chat, raised-hand or join notice never covers the buttons under it. The
 * bottom offset clears a 44px control row with its padding, plus the home
 * indicator inset on phones. Labels come from the page's locale because the
 * root layout renders the toaster outside the message provider.
 */
export function MeetToaster({ labels }: { labels: MeetToasterLabels }) {
  return (
    <Toaster
      containerAriaLabel={labels.region}
      toastOptions={{ closeButtonAriaLabel: labels.close }}
      offset={{
        top: '1rem',
        right: '1rem',
        bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))',
        left: '1rem',
      }}
      mobileOffset={{
        bottom: 'calc(5.5rem + env(safe-area-inset-bottom, 0px))',
      }}
    />
  );
}

/** The toaster for trees that already provide Meet's messages. */
export function LocalizedMeetToaster() {
  const t = useTranslations('meet.toaster');
  return <MeetToaster labels={{ close: t('close'), region: t('region') }} />;
}
