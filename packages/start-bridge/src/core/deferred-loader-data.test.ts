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
import { createContext, runInContext } from 'node:vm';
import { createElement as h } from 'react';
import { expect, it } from 'vitest';

type Profile = { name: string };

/** A page through the real router and React stream, as `createBridgeStartHandler` uses them. */
async function openPage(deferred: Promise<Profile>) {
  const routeTree = createRootRoute({
    loader: () => ({ deferred }),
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
  while (!/\$_TSR\.router.*<\/script>/su.test(first)) {
    const { done, value } = await reader.read();
    if (done) throw new Error('The page ended before its data');
    first += decoder.decode(value, { stream: true });
  }
  return {
    first,
    cut: () => reader.cancel(new Error('connection cut')),
    async rest() {
      let rest = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return rest;
        rest += decoder.decode(value, { stream: true });
      }
    },
  };
}

/** Runs inline scripts as a browser would and returns the restored promise. */
function browser() {
  const context = createContext({
    document: { currentScript: { remove() {} } },
  });
  runInContext('var self = this', context);
  return {
    run(html: string) {
      for (const [, script] of html.matchAll(
        /<script[^>]*>(.*?)<\/script[^>]*>/gisu
      ))
        runInContext(script!, context);
    },
    deferred: () =>
      runInContext(
        '$_TSR.router.matches.find((match) => match.l?.deferred).l.deferred',
        context
      ) as Promise<Profile>,
  };
}

const pending = Symbol('pending');
const state = (promise: Promise<unknown>) =>
  Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, 50, pending)),
  ]);

it('sends the page first and a pending loader value in a later nonced script', async () => {
  const deferred = Promise.withResolvers<Profile>();
  const page = await openPage(deferred.promise);
  expect(page.first).toContain('placeholder');

  deferred.resolve({ name: 'Synthetic Name' });
  const rest = await page.rest();
  expect(page.first).not.toContain('Synthetic Name');
  expect(rest).toContain('Synthetic Name');
  expect(rest).toContain('</html>');
  const scripts = `${page.first}${rest}`.match(/<script[^>]*>/giu) ?? [];
  expect(scripts.length).toBeGreaterThan(1);
  for (const script of scripts) expect(script).toContain('nonce="page-nonce"');
});

it('keeps a hostile name inside its script and restores it unchanged', async () => {
  const name =
    '</script><script>self.hostile = true</script><!--<script>\u2028\u2029"\'\\`${1}';
  const deferred = Promise.withResolvers<Profile>();
  const page = await openPage(deferred.promise);
  deferred.resolve({ name });
  const rest = await page.rest();
  expect(rest).toContain('self.hostile');
  expect(rest).not.toContain('</script><script>self.hostile');
  expect(rest).not.toContain('<!--');
  expect(rest).not.toMatch(/[\u2028\u2029]/u);
  for (const script of rest.match(/<script[^>]*>/giu) ?? [])
    expect(script).toContain('nonce="page-nonce"');

  const client = browser();
  client.run(page.first);
  const restored = client.deferred();
  expect(await state(restored)).toBe(pending);
  client.run(rest);
  expect(await state(restored)).toMatchObject({ name });
});

// Why useDeferredUser has a limit of its own.
it('leaves the value pending in the browser when the connection is cut', async () => {
  const deferred = Promise.withResolvers<Profile>();
  const page = await openPage(deferred.promise);
  const client = browser();
  client.run(page.first);
  await page.cut();
  // The late answer has nobody to go to and must not fail the server either.
  deferred.resolve({ name: 'Too Late' });
  expect(await state(client.deferred())).toBe(pending);
});
