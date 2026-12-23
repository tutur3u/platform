import { Relaunch } from './components/relaunch';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { createRoot } from 'react-dom/client';
import { adoptToken, ApiError } from './api';
import { I18nProvider } from './i18n';
import { loadPages } from './lib/load-pages';
import { router } from './router';
import { loadPreferences } from './saved-preferences';
import { applyLook, currentLook, watchSystemTheme } from './theme';
import { ThemedToaster } from './components/themed-toaster';
import './styles.css';

await adoptToken();
applyLook(currentLook());
// The first frame already shows the saved language, look and layout.
await loadPreferences();
applyLook(currentLook());
watchSystemTheme();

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

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={router} />
          <ThemedToaster />
          <Relaunch />
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
  // The other pages are read once the first is shown, so that each opens at once. A failure is met when one is opened.
  setTimeout(() => void loadPages().catch(() => undefined), 300);
}
