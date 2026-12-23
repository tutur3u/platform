// @vitest-environment node
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import families from '../../../cloudflare/vinext/families.json';

vi.mock('@tuturuuu/offline/provider', () => ({ OfflineProvider: () => null }));
vi.mock('@tuturuuu/tasks-ui/globals.css', () => ({}));
vi.mock('@tuturuuu/ui/document-transitions.css', () => ({}));
vi.mock('@/style/prosemirror.css', () => ({}));
vi.mock('@/style/react-easy-crop.css', () => ({}));
vi.mock('@tuturuuu/ui/custom/tailwind-indicator', () => ({
  TailwindIndicator: () => null,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('@tuturuuu/utils/common/nextjs', () => ({
  font: { className: '' },
  generateCommonMetadata: vi.fn(),
  viewport: {},
}));
vi.mock('@tuturuuu/utils/format', () => ({ cn: () => '' }));
vi.mock('@tuturuuu/utils/i18n-root-locale', () => ({
  resolveRootLocale: async () => 'en',
}));
vi.mock('next/root-params', () => ({ locale: async () => 'en' }));
vi.mock('next-intl/server', () => ({ getMessages: async () => ({}) }));
vi.mock('nuqs/adapters/next/app', () => ({ NuqsAdapter: () => null }));
vi.mock('@/components/providers', () => ({
  AppThemeProvider: () => null,
  Providers: () => null,
}));
vi.mock('@/components/privacy-consent', () => ({ PrivacyConsent: () => null }));
vi.mock('@/constants/configs', () => ({ siteConfig: { name: 'Web' } }));
vi.mock('@/i18n/client-messages', () => ({
  getPublicClientMessages: () => ({}),
}));
vi.mock('@/i18n/routing', () => ({ supportedLocales: ['en'] }));

afterEach(() => vi.unstubAllEnvs());

interface Registration {
  checkForUpdates?: boolean;
  options?: RegistrationOptions;
  swUrl?: string;
}

/** What the root layout registers in a build with this commit stamp. */
async function registrations(stamp: string) {
  vi.resetModules();
  vi.stubEnv('PLATFORM_DEPLOYMENT_STAMP', stamp);
  const { OfflineProvider } = await import('@tuturuuu/offline/provider');
  const { default: RootLayout } = await import('./layout');
  const found: Registration[] = [];
  async function visit(node: ReactNode): Promise<void> {
    for (const child of Children.toArray(node)) {
      if (!isValidElement(child)) continue;
      const { props, type } = child as ReactElement<
        Registration & { children?: ReactNode }
      >;
      if (type === OfflineProvider) {
        const { checkForUpdates, options, swUrl } = props;
        found.push({ checkForUpdates, options, swUrl });
      } else if (
        typeof type === 'function' &&
        type.name === 'ServiceWorkerBoundary'
      ) {
        await visit(
          await (type as (value: unknown) => Promise<ReactNode>)(props)
        );
        continue;
      }
      await visit(props.children);
    }
  }
  await visit(
    await RootLayout({
      children: null,
      params: Promise.resolve({ locale: 'en' }),
    })
  );
  return found;
}

it('registers the same worker address in every page family', async () => {
  const pages = families.families.filter(({ kind }) => kind === 'pages');
  expect(pages.length).toBeGreaterThan(1);
  // Families deploy separately, so each one can carry another commit stamp.
  for (const [index, { id }] of pages.entries()) {
    expect(await registrations(`build${index}`), id).toEqual([
      {
        checkForUpdates: true,
        options: { updateViaCache: 'none' },
        swUrl: '/serwist/sw.js',
      },
    ]);
  }
});
