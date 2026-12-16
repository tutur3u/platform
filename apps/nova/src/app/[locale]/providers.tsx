import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { InstantThemeSwap } from '@tuturuuu/ui/custom/instant-theme-swap';
import { SorbetPrePaintScript } from '@tuturuuu/ui/custom/sorbet-pre-paint';
import { tuturuuuThemeProviderProps } from '@tuturuuu/ui/custom/theme-provider-preset';
import { Toaster } from '@tuturuuu/ui/sonner';
import { ThemeProvider } from 'next-themes';
import type { ReactNode } from 'react';
import { getNovaAppSessionUserFromHeaders } from '@/lib/app-session';
import { ClientProviders } from './client-providers';

export async function Providers({ children }: { children: ReactNode }) {
  const nonce = requestNonce();
  const user = await getNovaAppSessionUserFromHeaders();
  return (
    <ThemeProvider
      {...tuturuuuThemeProviderProps}
      nonce={nonce}
      defaultTheme="dark"
    >
      <InstantThemeSwap nonce={nonce} />
      <SorbetPrePaintScript nonce={nonce} />
      <ClientProviders actorId={user?.id}>{children}</ClientProviders>
      <Toaster />
    </ThemeProvider>
  );
}
