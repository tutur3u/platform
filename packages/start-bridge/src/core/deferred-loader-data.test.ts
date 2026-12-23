// @vitest-environment node
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Scripts,
} from '@tanstack/react-router';
import {
  createRequestHandler,
  defaultStreamHandler,
} from '@tanstack/react-router/ssr/server';
import { createElement as h } from 'react';
import { expect, it } from 'vitest';

// The real router and React stream, as `createBridgeStartHandler` uses them.
it('sends the page first and a pending loader value in a later nonced script', async () => {
  const deferred = Promise.withResolvers<{ name: string }>();
  const routeTree = createRootRoute({
    loader: () => ({ deferred: deferred.promise }),
    component: () =>
      h(
        'html',
        null,
        h('body', null, h('main', null, 'placeholder'), h(Scripts))
      ),
  });
  const response = await createRequestHandler({
    request: new Request('https://app.example.test/'),
    createRouter: () =>
      createRouter({
        routeTree,
        history: createMemoryHistory({ initialEntries: ['/'] }),
        ssr: { nonce: 'page-nonce' },
      }),
  })(defaultStreamHandler);

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let first = '';
  while (!first.includes('</main>')) {
    const { done, value } = await reader.read();
    if (done) throw new Error('The page ended before its content');
    first += decoder.decode(value, { stream: true });
  }
  expect(first).toContain('placeholder');

  deferred.resolve({ name: 'Synthetic Name' });
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += decoder.decode(value, { stream: true });
  }
  expect(first).not.toContain('Synthetic Name');
  expect(rest).toContain('Synthetic Name');
  expect(rest).toContain('</html>');
  const scripts = `${first}${rest}`.match(/<script[^>]*>/gu) ?? [];
  expect(scripts.length).toBeGreaterThan(1);
  for (const script of scripts) expect(script).toContain('nonce="page-nonce"');
});
