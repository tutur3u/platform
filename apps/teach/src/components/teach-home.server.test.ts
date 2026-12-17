// @vitest-environment node
import { expect, it, vi } from 'vitest';

it('starts no timer while the Worker loads the module', async () => {
  const timer = vi.spyOn(globalThis, 'setTimeout');
  await import('./teach-home');
  expect(timer).not.toHaveBeenCalled();
});
