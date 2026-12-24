import { DeletedPage } from './components/deleted-page';
import { Relaunch } from './components/relaunch';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { createRoot } from 'react-dom/client';
import { adoptToken, ApiError } from './api';
import { followChatPage } from './chat-early';
import { keepUnsent, unsentAlone, unsentFiles, unsentWords } from './components/conversation-session';
import { errorNow, I18nProvider, textNow } from './i18n';
import { loadPages } from './lib/load-pages';
import { elsewhere, justStarted } from './lib/start-page';
import { router } from './router';
import { followAnswers } from './running-answers';
import { loadPreferences } from './saved-preferences';
import { applyLook, currentLook, watchSystemTheme } from './theme';
import { ThemedToaster } from './components/themed-toaster';
import { startGrowing } from './lib/grow';
import { startTabFocus } from './lib/tab-focus';
import { addWritten } from './lib/typed-text';
import { startTitleHints } from './lib/title-hints';
import './styles.css';

// The session leaves the address when it is adopted.
const started = justStarted(location);
await adoptToken();
const next = await elsewhere(started);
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
followChatPage(router, (words) => keepUnsent(addWritten(unsentWords(), words), unsentFiles(), unsentAlone()));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A refused token or a stopped server will not fix itself by asking again.
      retry: (count, error) => !(error instanceof ApiError && ['unauthorized', 'offline'].includes(error.code)) && count < 1,
      refetchOnWindowFocus: false,
      staleTime: 5_000,
    },
  },
});

await followAnswers(queryClient, { words: textNow, error: errorNow, open: (thread) => void router.navigate({ to: '/chat', search: { thread } }) });

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          <ThemedToaster />
          <DeletedPage />
          <Relaunch />
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
  // The other pages are read once the first is shown, so that each opens at once. A failure is met when one is opened.
  setTimeout(() => void loadPages().catch(() => undefined), 300);
}
