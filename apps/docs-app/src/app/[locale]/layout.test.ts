import { createElement, isValidElement, type ReactElement } from 'react';
import { expect, it, vi } from 'vitest';

const Providers = vi.hoisted(() => () => null);
const NuqsAdapter = vi.hoisted(() => () => null);
vi.mock('@tuturuuu/ui/globals.css', () => ({}));
vi.mock('@tuturuuu/satellite/providers', () => ({ Providers }));
vi.mock('@tuturuuu/start-bridge/csp', () => ({ requestNonce: () => 'n' }));
vi.mock('@tuturuuu/ui/nuqs-adapter', () => ({ NuqsAdapter }));
vi.mock('@tuturuuu/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('@tuturuuu/start-bridge/next/root-params', () => ({
  locale: async () => 'vi',
}));

import Layout from './layout';

function find(
  node: unknown,
  type: unknown
): ReactElement<Record<string, unknown>> | null {
  if (!isValidElement(node)) return null;
  if (node.type === type) return node as ReactElement<Record<string, unknown>>;
  const children = (node.props as { children?: unknown }).children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const match = find(child, type);
    if (match) return match;
  }
  return null;
}

it('sets the page language from the route locale', async () => {
  expect((await Layout({ children: null })).props).toHaveProperty('lang', 'vi');
});

it('launches as Documents and verifies docs-app sessions', async () => {
  const providers = find(await Layout({ children: null }), Providers);
  expect(providers?.props).toMatchObject({
    currentApp: 'documents',
    sessionApp: 'docs-app',
    nonce: 'n',
  });
});

it('gives pages a URL-state adapter for the shell settings dialog', async () => {
  const Page = () => null;
  const tree = await Layout({ children: createElement(Page) });
  const adapter = find(find(tree, Providers), NuqsAdapter);
  expect(find(adapter, Page)).not.toBeNull();
});
