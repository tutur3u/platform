import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ cacheLife: vi.fn() }));

const START = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const latest = {
  version: '9.8.7',
  build: 90807,
  published: '2026-12-25T11:00:00.000Z',
  name: 'Tuturuuu',
  app: 'com.tuturuuu.desktop',
  processor: 'arm64',
  macos: '13.0',
  files: {
    image: {
      name: 'Tuturuuu-macos-arm64.dmg',
      size: 200_000_000,
      sha256: 'b'.repeat(64),
    },
  },
};
const mac = {
  app: 'Tuturuuu',
  version: '9.8.7',
  build: 90807,
  publishedAt: '2026-12-25T11:00:00.000Z',
  url: 'https://tuturuuu.com/desktop/download/9.8.7/Tuturuuu-macos-arm64.dmg',
  size: 200_000_000,
  sha256: 'b'.repeat(64),
  minimumOs: '13',
  limits: ['sign_in'],
};
const request = vi.fn<typeof fetch>();
const answer = (value: unknown, status = 200) =>
  request.mockResolvedValueOnce(Response.json(value, { status }));

// A new copy of the module for each test starts without an earlier answer.
async function load(macos: unknown = { newest: true, limits: ['sign_in'] }) {
  vi.resetModules();
  const { NEW_DESKTOP } = await import('./new-desktop');
  Object.assign(NEW_DESKTOP, { macos, windows: null, linux: null });
  const { getNewDesktops } = await import('./new-desktop.server');
  return async () => (await getNewDesktops()).macos;
}

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(Date, 'now').mockReturnValue(START);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the newest Mac app', () => {
  it('comes from latest.json with the limits the page ships', async () => {
    const read = await load();
    answer(latest);
    expect(await read()).toEqual(mac);
    expect(request.mock.calls[0]?.[0]).toBe(
      'https://tuturuuu.com/desktop/download/latest.json'
    );
  });

  it('is off while no version is public, and again when it is withdrawn', async () => {
    const read = await load();
    answer({ version: null });
    expect(await read()).toBeNull();
    answer(latest);
    expect(await read()).toEqual(mac);
    answer({ version: null });
    expect(await read()).toBeNull();
    answer({}, 503);
    expect(await read()).toBeNull();
  });

  it('keeps the last answer for an hour while the file cannot be read', async () => {
    const read = await load();
    answer({}, 404);
    expect(await read()).toBeNull();
    answer(latest);
    await read();
    request.mockRejectedValueOnce(new Error('offline'));
    vi.mocked(Date.now).mockReturnValue(START + HOUR - 1);
    expect(await read()).toEqual(mac);
    answer({}, 503);
    vi.mocked(Date.now).mockReturnValue(START + HOUR);
    expect(await read()).toBeNull();
  });

  const image = (change: object) => ({
    ...latest,
    files: { image: { ...latest.files.image, ...change } },
  });
  it.each([
    ['no version', { ...latest, version: undefined }],
    ['a path in the version', { ...latest, version: '1.0.0/../2.0.0' }],
    ['another app', { ...latest, name: 'Tuturuuu (Nightly)' }],
    ['another processor', { ...latest, processor: 'x64' }],
    ['no macOS version', { ...latest, macos: '' }],
    ['another file', image({ name: 'Other.dmg' })],
    ['no size', image({ size: 0 })],
    ['a short checksum', image({ sha256: 'b'.repeat(63) })],
    ['no files', { ...latest, files: undefined }],
    ['no object', null],
    ['a large answer', { ...latest, more: 'x'.repeat(20_000) }],
  ])('never becomes a download from %s', async (_, value) => {
    const read = await load();
    answer(value);
    expect(await read()).toBeNull();
  });

  it.each([
    ['nothing', undefined, undefined],
    ['text', '90807', 'today'],
    ['other values', 1.5, 1_800_000_000],
  ])(
    'stays a download with %s for the build and date',
    async (_, build, published) => {
      const read = await load();
      answer({ ...latest, build, published });
      expect(await read()).toEqual({
        ...mac,
        build: undefined,
        publishedAt: undefined,
      });
    }
  );

  it('asks nothing while the switch is off or holds fixed values', async () => {
    expect(await (await load(null))()).toBeNull();
    expect(await (await load(mac))()).toEqual(mac);
    expect(request).not.toHaveBeenCalled();
  });
});
