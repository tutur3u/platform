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
  Object.assign(NEW_DESKTOP, { macos });
  const { getNewDesktop } = await import('./new-desktop.server');
  return () => getNewDesktop('macos');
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

  it.each([
    ['9.8.6', ['sign_in', 'lumen_link']],
    ['9.8.7', ['sign_in', 'unsigned']],
    ['9.8.10', ['sign_in', 'unsigned']],
    ['10.0.0', ['sign_in', 'unsigned']],
  ])('shows version %s only the limits it has', async (version, limits) => {
    const read = await load({
      newest: true,
      limits: ['sign_in', 'lumen_link', 'unsigned'],
      solvedIn: { lumen_link: '9.8.7' },
      since: { unsigned: '9.8.7' },
    });
    answer({ ...latest, version });
    expect((await read())?.limits).toEqual(limits);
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

  it('stays when its list is gone for a moment', async () => {
    const read = await load();
    answer(latest);
    await read();
    answer({}, 404);
    expect(await read()).toEqual(mac);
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

describe('each other system', () => {
  const systems = {
    macosIntel: {
      list: 'latest-mac-x64.json',
      file: 'Tuturuuu-macos-x64.dmg',
      lowest: { macos: '13.0' },
      minimumOs: '13',
    },
    windows: {
      list: 'latest-windows-x64.json',
      file: 'Tuturuuu-windows-x64-setup.exe',
      lowest: { windows: '11' },
      minimumOs: '11',
    },
    linux: {
      list: 'latest-linux-x64.json',
      file: 'Tuturuuu-linux-x64.deb',
      lowest: { linux: '24.04' },
      minimumOs: '24.04',
    },
  } as const;
  type System = keyof typeof systems;
  const names = Object.keys(systems) as System[];
  const listOf = (system: System, version: string, build: number) => ({
    ...latest,
    macos: undefined,
    ...systems[system].lowest,
    processor: 'x64',
    version,
    build,
    limits: ['beta', 'no_updates'],
    files: { image: { ...latest.files.image, name: systems[system].file } },
  });

  /** Answers each address on its own; an address without an answer is 404. */
  async function open(answers: Record<string, () => Promise<Response>>) {
    vi.resetModules();
    request.mockImplementation(async (address) => {
      const list = String(address).split('/').at(-1) ?? '';
      return answers[list]?.() ?? new Response(null, { status: 404 });
    });
    const { NEW_DESKTOP } = await import('./new-desktop');
    const listed = { newest: true, named: ['beta', 'no_updates'] };
    Object.assign(NEW_DESKTOP, { windows: listed, linux: listed });
    return (await import('./new-desktop.server')).getNewDesktop;
  }
  const json = (value: unknown) => async () => Response.json(value);

  it.each(names)('reads %s from its own list', async (system) => {
    const { list, file, minimumOs } = systems[system];
    const get = await open({ [list]: json(listOf(system, '9.9.0', 90900)) });
    expect(await get(system)).toMatchObject({
      version: '9.9.0',
      build: 90900,
      url: `https://tuturuuu.com/desktop/download/9.9.0/${file}`,
      minimumOs,
      limits: ['beta', 'no_updates'],
    });
    for (const other of names)
      if (other !== system) expect(await get(other)).toBeNull();
    expect(await get('macos')).toBeNull();
  });

  it.each(names)('is not offered for %s without its limits', async (s) => {
    const list = listOf(s, '9.9.0', 90900);
    for (const limits of [undefined, null, 'beta', ['beta', 'lumen_keep']]) {
      const get = await open({ [systems[s].list]: json({ ...list, limits }) });
      expect(await get(s)).toBeNull();
    }
  });

  it('names Windows and Linux in full or not at all', async () => {
    vi.resetModules();
    const { NEW_DESKTOP } = await import('./new-desktop');
    const { getNewDesktop } = await import('./new-desktop.server');
    for (const system of ['windows', 'linux'] as const) {
      const item = NEW_DESKTOP[system];
      expect(item && 'newest' in item).toBeFalsy();
      expect(await getNewDesktop(system)).toEqual(item);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('takes the limits of Apple silicon from the page alone', async () => {
    const get = await open({ 'latest.json': json({ ...latest, limits: [] }) });
    const limits = (await get('macos'))?.limits;
    expect(limits).toContain('native_gaps');
    expect(limits).toContain('sign_in');
  });

  it.each(names)(
    'is not offered for %s with the list of the Mac',
    async (s) => {
      const get = await open({ [systems[s].list]: json(latest) });
      expect(await get(s)).toBeNull();
    }
  );

  it.each([
    ['is missing', async () => new Response(null, { status: 404 })],
    ['names no version', json({ version: null })],
    ['is broken', json('nothing')],
    ['fails', () => Promise.reject(new Error('offline'))],
    ['never answers', () => new Promise<never>(() => undefined)],
  ])('keeps its version when the list of another %s', async (_, other) => {
    const get = await open({
      'latest.json': json(latest),
      'latest-windows-x64.json': json(listOf('windows', '9.9.0', 90900)),
      'latest-mac-x64.json': other,
      'latest-linux-x64.json': other,
    });
    void get('macosIntel');
    void get('linux');
    expect(await get('macos')).toMatchObject({
      version: '9.8.7',
      build: 90807,
    });
    expect(await get('windows')).toMatchObject({
      version: '9.9.0',
      build: 90900,
    });
  });

  it.each(names)('is off for %s at once when its list is gone', async (s) => {
    const answers = { [systems[s].list]: json(listOf(s, '9.9.0', 90900)) };
    const get = await open(answers);
    expect(await get(s)).toMatchObject({ version: '9.9.0' });
    delete answers[systems[s].list];
    expect(await get(s)).toBeNull();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('keeps the last answer of each system apart', async () => {
    const answers: Record<string, () => Promise<Response>> = {
      'latest.json': json(latest),
      'latest-linux-x64.json': json(listOf('linux', '9.9.0', 90900)),
    };
    const get = await open(answers);
    await get('macos');
    await get('linux');
    answers['latest.json'] = () => Promise.reject(new Error('offline'));
    answers['latest-linux-x64.json'] = answers['latest.json'];
    expect(await get('macos')).toMatchObject({ version: '9.8.7' });
    expect(await get('linux')).toMatchObject({ version: '9.9.0' });
    expect(await get('windows')).toBeNull();
  });
});
