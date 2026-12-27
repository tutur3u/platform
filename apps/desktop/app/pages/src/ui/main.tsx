import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { createRoot } from 'react-dom/client';
import type { AppsBridge } from './routes/apps/apps-api';
import { connectApps } from './routes/apps/apps-api';
import { isSearchHere, isSettingsHere, partsOf } from './app/place';
import { appRouter, goTo } from './app/router';
import { type LookBridge, startLook } from './app/look/look-api';
import { beforeFirstFrame, loadOthers } from './app/views';
import { ThemedToaster } from './components/themed-toaster';
import { I18nProvider } from './i18n';
import { startTabFocus } from './lib/tab-focus';
import { startTitleHints } from './lib/title-hints';
import { watchSystemTheme } from './theme';
import { call, onChange, onGo } from './this-mac';
import './styles.css';

// Settings and the search box lie over the app, which stays in sight around them.
document.documentElement.toggleAttribute(
  'data-over',
  isSettingsHere || isSearchHere
);

// At once, so that no place the app asks for is missed.
onGo(goTo);
startTitleHints();
startTabFocus();

/** Nothing here comes from the internet, so there is no reason to wait for it or to ask twice. */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      networkMode: 'always',
      // What was asked for ahead stays until Settings closes, and its document with it.
      ...(isSettingsHere && { gcTime: Number.POSITIVE_INFINITY }),
    },
    mutations: { networkMode: 'always' },
  },
});

const apps: AppsBridge = {
  async call(name, given) {
    const answer = await call(`apps.${name}`, given);
    if (!answer.ok) throw new Error(answer.why);
    return answer.value as never;
  },
  onChange: (run) => void onChange(run),
};
connectApps(apps, queryClient);

const look: LookBridge = {
  async call(name, given) {
    const answer = await call(`look.${name}`, given);
    if (!answer.ok) throw new Error(answer.why);
    return answer.value as never;
  },
  onChange: (run) => void onChange(run),
};
watchSystemTheme();
const [first = ''] = partsOf(location.hash.slice(1));
// The first frame already shows the chosen look, and the page with its font.
await beforeFirstFrame(first, () => startLook(look, queryClient));
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <I18nProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <RouterProvider router={appRouter as never} />
          <ThemedToaster />
        </TooltipProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
if (!isSettingsHere && !isSearchHere) void loadOthers(location.hash);
