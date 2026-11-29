import { isValidElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

const Providers = vi.hoisted(() => () => null);
vi.mock('@tuturuuu/ui/globals.css', () => ({}));
vi.mock('@tuturuuu/satellite/providers', () => ({ Providers }));
vi.mock('@tuturuuu/start-bridge/csp', () => ({ requestNonce: () => 'n' }));
vi.mock('@tuturuuu/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'vi' }));

import Layout from './layout';

function find(node: unknown): ReactElement<Record<string, unknown>> | null {
  if (!isValidElement(node)) return null;
  if (node.type === Providers)
    return node as ReactElement<Record<string, unknown>>;
  const children = (node.props as { children?: unknown }).children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const match = find(child);
    if (match) return match;
  }
  return null;
}

it('launches as slides and verifies its own slides session by default', async () => {
  const providers = find(await Layout({ children: null }));
  expect(providers?.props).toMatchObject({
    currentApp: 'slides',
    nonce: 'n',
  });
  // The launcher slug is also the app-session audience, so Providers'
  // sessionApp default verifies the right session.
  expect(providers?.props).not.toHaveProperty('sessionApp');
});
