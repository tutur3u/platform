import React from 'react';
import { getMessages, type Locale } from '../l10n';
import { Banner } from '../ui';

/** Shown before and after sign-in while the Flutter app's entries remain. */
export function KeptDataNotice({ locale }: { readonly locale: Locale }) {
  const m = getMessages(locale);
  return (
    <Banner
      testID="keptDataNotice"
      tone="warning"
      title={m.connectedKeptTitle}
      description={m.connectedKeptBody}
    />
  );
}
