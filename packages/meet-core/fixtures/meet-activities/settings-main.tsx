import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@tuturuuu/ui/sonner';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import enMessages from '../../../../apps/meet/messages/en.json';
import viMessages from '../../../../apps/meet/messages/vi.json';
import '../../../../packages/ui/src/globals.css';
import { SettingsDialogScene } from './settings-dialog-scene';

// Meet's settings dialog on its own, without the call fixture's editor, for
// checking the shared settings shell in a real browser:
// /settings.html?settingsDialog=open&settingsTab=mira&theme=light&locale=vi
const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') !== 'light'
);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
document.documentElement.lang = locale;
const messages = locale === 'vi' ? viMessages : enMessages;

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <TooltipProvider>
        <main className="min-h-dvh bg-background p-8 text-foreground">
          Meet
        </main>
        <SettingsDialogScene
          miraLabel={messages.meet.mira_adults.settings_tab}
        />
        <Toaster />
      </TooltipProvider>
    </NextIntlClientProvider>
  </QueryClientProvider>
);
