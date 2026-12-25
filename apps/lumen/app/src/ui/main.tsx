import { DeletedPage } from './components/deleted-page';
import { Relaunch } from './components/relaunch';
import { StartMissed } from './components/start-missed';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { createRoot } from 'react-dom/client';
import { adoptToken } from './api';
import { followChatPage } from './chat-early';
import { keepUnsent, unsentFiles, unsentTags, unsentWords } from './components/conversation-session';
import { errorNow, I18nProvider, textNow } from './i18n';
import { loadPages } from './lib/load-pages';
import { elsewhere, justStarted, ledOn } from './lib/start-page';
import { createQueryClient } from './query-client';
import { router } from './router';
import { followAnswers } from './running-answers';
import { loadPreferences } from './saved-preferences';
import { applyLook, currentLook, watchSystemTheme } from './theme';
import { ThemedToaster } from './components/themed-toaster';
import { WholeFolder } from './components/whole-folder';
import { startGrowing } from './lib/grow';
import { startTabFocus } from './lib/tab-focus';
import { addWritten } from './lib/typed-text';
import { startTitleHints } from './lib/title-hints';
import './styles.css';

// The session leaves the address when it is adopted.
const started = justStarted(location);
const led = ledOn(location);
await adoptToken();
const next = await elsewhere(started, led);
if (next) {
  location.replace(next);
  // Nothing of this project shows while the other one opens.
  await new Promise(() => undefined);
}
applyLook(currentLook());
// The first frame already shows the saved language, look and layout.
await loadPreferences();
applyLook(currentLook());
watchSystemTheme();
startTitleHints();
startTabFocus();
startGrowing();
// Words typed for a chat that never came wait in the next new one.
followChatPage(router, (words) => keepUnsent(addWritten(unsentWords(), words), unsentFiles(), unsentTags()));

const queryClient = createQueryClient();

await followAnswers(queryClient, { words: textNow, error: errorNow, open: (thread) => void router.navigate({ to: '/chat', search: { thread } }) });

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          <ThemedToaster />
          <StartMissed />
          <WholeFolder />
          <DeletedPage />
          <Relaunch />
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
  // The other pages are read once the first is shown, so that each opens at once. A failure is met when one is opened.
  setTimeout(() => void loadPages().catch(() => undefined), 300);
}
