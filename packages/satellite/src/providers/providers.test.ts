import { readFileSync } from 'node:fs';
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
  Suspense,
} from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  messages: vi.fn(),
  session: vi.fn(),
}));
vi.mock('next/server', () => ({ connection: mocks.connection }));
vi.mock('../auth', () => ({ getSatelliteAppSessionUser: mocks.session }));
vi.mock('./client-providers', () => ({ ClientProviders: () => null }));
vi.mock('../components/version-badge-gate', () => ({
  SatelliteVersionBadge: () => null,
}));
vi.mock('@tuturuuu/utils/launchable-apps', () => ({
  getLaunchableAppByTitle: () => undefined,
}));
vi.mock('next-intl', () => ({ NextIntlClientProvider: () => null }));
vi.mock('next-intl/server', () => ({ getMessages: mocks.messages }));
vi.mock('next-themes', () => ({ ThemeProvider: () => null }));

import { SorbetPrePaintScript } from '@tuturuuu/ui/custom/sorbet-pre-paint';
import { NextIntlClientProvider } from 'next-intl';
import { Providers } from './providers';

type ChildrenElement = ReactElement<{ children: ReactNode }>;

function intlProvider(props: Partial<Parameters<typeof Providers>[0]>) {
  const theme = Providers({ children: 'content', ...props });
  const suspense = Children.toArray(theme.props.children).find(
    (child) => isValidElement(child) && child.type === Suspense
  ) as ChildrenElement;
  return suspense.props.children as ChildrenElement;
}

function verifiedProvider(
  props: Partial<Parameters<typeof Providers>[0]> = { currentApp: 'tasks' }
) {
  return intlProvider(props).props.children as ReactElement<{
    children: ReactNode;
    currentApp: 'tasks';
  }>;
}

async function runVerifiedProvider(
  props?: Partial<Parameters<typeof Providers>[0]>
) {
  const element = verifiedProvider(props);
  const render = element.type as (props: typeof element.props) => Promise<
    ReactElement<{
      actorId?: string;
      accountSync?: boolean;
      currentApp: string;
      children: ReactNode;
    }>
  >;
  return render(element.props);
}

const source = readFileSync('src/providers/providers.tsx', 'utf8');

describe('satellite providers', () => {
  it('renders the Sorbet pre-paint script outside the Suspense boundary', () => {
    const theme = Providers({ children: 'content', currentApp: 'tasks' });
    const children = Children.toArray(theme.props.children);
    const scriptIndex = children.findIndex(
      (child) => isValidElement(child) && child.type === SorbetPrePaintScript
    );
    const suspenseIndex = children.findIndex(
      (child) => isValidElement(child) && child.type === Suspense
    );
    expect(scriptIndex).toBeGreaterThanOrEqual(0);
    expect(scriptIndex).toBeLessThan(suspenseIndex);
  });

  it('stamps the CSP nonce on the theme and Sorbet pre-paint scripts', () => {
    const theme = Providers({
      children: 'content',
      currentApp: 'tasks',
      nonce: 'nonce-1',
    });
    const script = Children.toArray(theme.props.children).find(
      (child) => isValidElement(child) && child.type === SorbetPrePaintScript
    ) as ReactElement<{ nonce?: string }>;
    expect((theme.props as { nonce?: string }).nonce).toBe('nonce-1');
    expect(script.props.nonce).toBe('nonce-1');
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.connection.mockResolvedValue(undefined);
    mocks.session.mockResolvedValue({ id: 'actor-1' });
  });

  it('waits for request-time rendering before time-sensitive session verification', async () => {
    let release!: () => void;
    mocks.connection.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      })
    );
    const pending = runVerifiedProvider();
    expect(mocks.connection).toHaveBeenCalledOnce();
    expect(mocks.session).not.toHaveBeenCalled();
    release();
    const rendered = await pending;
    expect(mocks.session).toHaveBeenCalledWith('tasks');
    expect(rendered.props.actorId).toBe('actor-1');
    expect(rendered.props.currentApp).toBe('tasks');
  });

  it('verifies the app-session audience apart from the launcher slug', async () => {
    const rendered = await runVerifiedProvider({
      currentApp: 'documents',
      sessionApp: 'docs-app',
    });
    expect(mocks.session).toHaveBeenCalledWith('docs-app');
    expect(rendered.props.actorId).toBe('actor-1');
    expect(rendered.props.currentApp).toBe('documents');
  });

  it('does not resolve a session when the request boundary rejects', async () => {
    mocks.connection.mockRejectedValue(new Error('request unavailable'));
    await expect(runVerifiedProvider()).rejects.toThrow('request unavailable');
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it('keeps runtime i18n resolution inside suspense and theme setup outside', () => {
    const themeProvider = source.indexOf('<ThemeProvider');
    const suspense = source.indexOf('<Suspense ');
    const intlProvider = source.indexOf('<IntlProvider>');
    const intlProviderEnd = source.indexOf('</IntlProvider>');
    const suspenseEnd = source.lastIndexOf('</Suspense>');
    const themeProviderEnd = source.indexOf('</ThemeProvider>');

    expect(themeProvider).toBeGreaterThan(-1);
    expect(themeProvider).toBeLessThan(suspense);
    expect(suspense).toBeLessThan(intlProvider);
    expect(intlProvider).toBeLessThan(intlProviderEnd);
    expect(intlProviderEnd).toBeLessThan(suspenseEnd);
    expect(suspenseEnd).toBeLessThan(themeProviderEnd);
  });

  it('sends the browser only the listed message groups', async () => {
    mocks.messages.mockResolvedValue({
      common: { save: 'Save' },
      server: { title: 'Server' },
    });
    const intl = intlProvider({ clientMessageGroups: ['common'] });
    const render = intl.type as (
      props: typeof intl.props
    ) => Promise<ReactElement<{ messages: unknown }>>;
    const rendered = await render(intl.props);
    expect(rendered.type).toBe(NextIntlClientProvider);
    expect(rendered.props.messages).toEqual({ common: { save: 'Save' } });
  });

  it('leaves the provider unchanged for apps without a list', () => {
    expect(intlProvider({}).type).toBe(NextIntlClientProvider);
    expect(mocks.messages).not.toHaveBeenCalled();
  });

  it('disables accountSync on anonymous pages so shell profile queries do not fire', async () => {
    mocks.session.mockResolvedValue(null);
    const rendered = await runVerifiedProvider({ currentApp: 'tools' });
    expect(rendered.props.actorId).toBeUndefined();
    expect(rendered.props.accountSync).toBe(false);
  });
});
