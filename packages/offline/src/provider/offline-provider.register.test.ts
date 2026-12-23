import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfflineProvider, type OfflineProviderProps } from './offline-provider';

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  // Runs effects at once, so the provider can be called without a renderer.
  useEffect: (effect: () => void) => effect(),
}));
vi.mock('./chunk-reload-guard', () => ({ installChunkReloadGuard: vi.fn() }));

const update = vi.fn();
const register = vi.fn();
const error = vi.spyOn(console, 'error');
let page = 0;

beforeEach(() => {
  page += 1;
  update.mockReset().mockResolvedValue(undefined);
  register.mockReset().mockResolvedValue({ update });
  error.mockReset().mockImplementation(() => {});
  vi.stubGlobal('window', {});
  vi.stubGlobal('navigator', { serviceWorker: { register } });
});
afterEach(() => vi.unstubAllGlobals());

async function load(props: Partial<OfflineProviderProps>, times = 1) {
  for (let count = 0; count < times; count += 1)
    OfflineProvider({ children: null, swUrl: `/sw-${page}.js`, ...props });
  await new Promise((resolve) => setTimeout(resolve));
}

it('checks for a new version once per page load when asked', async () => {
  await load({ checkForUpdates: true }, 3);
  expect(register).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledOnce();
});

it('leaves the check to the browser by default', async () => {
  await load({});
  expect(register).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
});

it('keeps the registration when the check fails', async () => {
  update.mockRejectedValue(new TypeError('offline'));
  await load({ checkForUpdates: true });
  expect(update).toHaveBeenCalledOnce();
  expect(error).not.toHaveBeenCalled();
});

it('reports a failed registration once and does not check', async () => {
  register.mockRejectedValue(new TypeError('refused'));
  await load({ checkForUpdates: true });
  expect(error).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
});
