import {
  type ErrorComponentProps,
  HeadContent,
  Scripts,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { withAppBase } from '@tuturuuu/start-bridge/start/base-path';
import { AppErrorBoundary } from '@tuturuuu/ui/custom/app-error-boundary';
import { StatusPage } from '@tuturuuu/ui/custom/status-page';
import type { ReactElement, ReactNode } from 'react';
import { AppProviders } from './app-providers';

function useRootLocale(): 'en' | 'vi' {
  return useRouterState({
    select: (state: {
      matches: ReadonlyArray<{ routeId: string; context: unknown }>;
    }): 'en' | 'vi' => {
      const context = state.matches.find(
        (match) => match.routeId === '__root__'
      )?.context;
      return context &&
        typeof context === 'object' &&
        'locale' in context &&
        context.locale === 'vi'
        ? 'vi'
        : 'en';
    },
  });
}

export function Document({ children }: { children: ReactNode }): ReactElement {
  return (
    <html lang={useRootLocale()} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="tasks-font overflow-y-auto bg-root-background antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

export function TasksError({
  error,
  reset,
}: ErrorComponentProps): ReactElement {
  if (import.meta.env.SSR) console.error('Tasks render failed');
  const locale = useRootLocale();
  const router = useRouter();
  return (
    <AppProviders locale={locale} params={{}}>
      <AppErrorBoundary
        appName="Tasks"
        chrome="page"
        homeHref={withAppBase('/')}
        locale={locale}
        error={
          error instanceof Error
            ? error
            : new Error('Tasks page failed', { cause: error })
        }
        reset={() => {
          void router.invalidate({ sync: true }).then(() => reset?.());
        }}
      />
    </AppProviders>
  );
}

/** Unknown paths: the shared Tuturuuu status page (served as a 404). */
export function TasksNotFound(): ReactElement {
  return (
    <StatusPage
      appHref={withAppBase('/')}
      appName="Tasks"
      locale={useRootLocale()}
      variant="not-found"
    />
  );
}
