import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

test('the main release gate loads repository code only from scripts/ci', async (t) => {
  const gate = new URL('./wait-release-main.mjs', import.meta.url);
  const ownedDirectory = new URL('./', import.meta.url);
  const graph = new Set([gate.href]);

  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (graph.has(context.parentURL) && !resolved.url.startsWith('node:')) {
        assert.ok(
          resolved.url.startsWith(ownedDirectory.href),
          `Main release gate dependency is outside scripts/ci: ${specifier}`
        );
        graph.add(resolved.url);
      }
      return resolved;
    },
  });
  t.after(() => hook.deregister());

  const { waitReleaseMain } = await import(gate.href);
  assert.equal(typeof waitReleaseMain, 'function');
  assert.ok(graph.has(new URL('./commit-run-listing.mjs', gate).href));
});
