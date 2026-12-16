import { type AbstractIntlMessages, NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

/**
 * The provider's zone, the same on the server and in the browser. Anonymous
 * documents may be cached and the saved profile zone needs a database read,
 * so the server never guesses a viewer zone. A date shown in the viewer's
 * own zone passes it explicitly (`useMeetingTimeZone`), which each component
 * resolves after its own hydration; changing the provider's zone instead
 * would reach Suspense boundaries that have not hydrated yet.
 */
export const SERVER_TIME_ZONE = 'UTC';

export function MeetIntlProvider({
  locale,
  messages,
  children,
}: {
  locale: string;
  messages: AbstractIntlMessages;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={messages}
      timeZone={SERVER_TIME_ZONE}
    >
      {children}
    </NextIntlClientProvider>
  );
}
