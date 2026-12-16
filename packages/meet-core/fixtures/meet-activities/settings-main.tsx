import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { Toaster } from '@tuturuuu/ui/sonner';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsAdapter } from 'nuqs/adapters/react';
import { createRoot } from 'react-dom/client';
import enMessages from '../../../../apps/meet/messages/en.json';
import viMessages from '../../../../apps/meet/messages/vi.json';
import '../../../../packages/ui/src/globals.css';
import {
  SETTINGS_SCENE_ACCOUNT_ID,
  SettingsDialogScene,
} from './settings-dialog-scene';

// Meet settings on their own, without the call fixture's editor:
// /settings.html?scene=call&role=participant&theme=light&locale=vi
// `scene` is workspace (the default), meeting, waiting or call; `role` is host
// or participant. Add settingsDialog=open&settingsTab=<page> to open a page.
const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') !== 'light'
);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
document.documentElement.lang = locale;

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'vi' ? viMessages : enMessages}
      timeZone="UTC"
    >
      <NuqsAdapter>
        <TooltipProvider>
          <WorkspaceVisibilityProvider actorId={SETTINGS_SCENE_ACCOUNT_ID}>
            <SettingsDialogScene
              role={
                params.get('role') === 'participant' ? 'participant' : 'host'
              }
              scene={params.get('scene')}
            />
          </WorkspaceVisibilityProvider>
          <Toaster />
        </TooltipProvider>
      </NuqsAdapter>
    </NextIntlClientProvider>
  </QueryClientProvider>
);
