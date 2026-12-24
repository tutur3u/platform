import { pickClientMessages } from '@tuturuuu/utils/client-messages';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import type { ReactNode } from 'react';
import { clientMessageGroups } from '@/i18n/client-messages.bridge.gen';

/** Sends the browser the texts its components use, not the whole file. */
export async function FormsIntlProvider({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider
      messages={pickClientMessages(await getMessages(), clientMessageGroups)}
    >
      {children}
    </NextIntlClientProvider>
  );
}
