import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './commands';
import type { FinanceCommandInput } from './finance';
import { getWalletArchiveFilter, handleWallets } from './finance-wallets';

const WALLET_URL =
  'https://finance.tuturuuu.com/api/workspaces/ws-1/wallets/wallet-1';
const ARCHIVED_AT = '2026-12-01T00:00:00.000Z';

async function writeTestConfig() {
  const dir = await mkdtemp(join(tmpdir(), 'tuturuuu-cli-wallets-'));
  const path = join(dir, 'config.json');
  await writeFile(
    path,
    `${JSON.stringify({
      baseUrl: 'https://tuturuuu.com',
      currentWorkspaceId: 'ws-1',
      session: { accessToken: 'access-token', refreshToken: 'refresh-token' },
    })}\n`
  );
  vi.stubEnv('TUTURUUU_CONFIG', path);
  // No prompt even when the test runner has a terminal attached.
  vi.stubEnv('CI', 'true');
}

function captureStdout() {
  const chunks: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  return () => chunks.join('');
}

function walletsListResponse() {
  return Response.json([
    { id: 'cash', name: 'Cash', balance: 10, currency: 'USD' },
    {
      archived_at: ARCHIVED_AT,
      balance: 0,
      currency: 'USD',
      id: 'old',
      name: 'Old Card',
    },
  ]);
}

function putCalls(fetchMock: {
  mock: { calls: unknown[][] };
}): [unknown, RequestInit | undefined][] {
  return fetchMock.mock.calls
    .map(([url, init]): [unknown, RequestInit | undefined] => [
      url,
      init as RequestInit | undefined,
    ])
    .filter(([, init]) => init?.method === 'PUT');
}

function onlyPutCall(fetchMock: { mock: { calls: unknown[][] } }) {
  const calls = putCalls(fetchMock);
  expect(calls).toHaveLength(1);
  return calls[0] ?? [undefined, undefined];
}

describe('ttr finance wallets archive support', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('lists active wallets by default', async () => {
    await writeTestConfig();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(walletsListResponse());
    const output = captureStdout();

    await runCli(['finance', 'wallets', '--json', '--no-update-check']);

    const body = JSON.parse(output());
    expect(body.data.map((wallet: { id: string }) => wallet.id)).toEqual([
      'cash',
    ]);
    expect(body.data[0].archived).toBe(false);
  });

  it('lists archived wallets with --include-archived and --archived-only', async () => {
    await writeTestConfig();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      walletsListResponse()
    );
    let output = captureStdout();

    await runCli([
      'finance',
      'wallets',
      'list',
      '--include-archived',
      '--json',
      '--no-update-check',
    ]);
    expect(
      JSON.parse(output()).data.map(
        (wallet: { archived: boolean; id: string }) =>
          `${wallet.id}:${wallet.archived}`
      )
    ).toEqual(['cash:false', 'old:true']);

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      walletsListResponse()
    );
    output = captureStdout();
    await runCli([
      'finance',
      'wallets',
      'list',
      '--archived-only',
      '--no-update-check',
    ]);
    expect(output()).toContain('Old Card');
    expect(output()).toContain('Archived');
    expect(output()).toContain(ARCHIVED_AT);
    expect(output()).not.toContain('Cash');
  });

  it('refuses conflicting archive filters before fetching', async () => {
    await writeTestConfig();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await expect(
      runCli([
        'finance',
        'wallets',
        '--archived-only',
        '--include-archived',
        '--no-update-check',
      ])
    ).rejects.toThrow('Use either --archived-only or --include-archived.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a word read as an archive flag value', () => {
    // `--archived-only list` parses `list` as the flag's value.
    expect(() => getWalletArchiveFilter({ 'archived-only': 'list' })).toThrow(
      '--archived-only does not take a value.'
    );
    expect(getWalletArchiveFilter({ 'include-archived': 'false' })).toBe(
      'active'
    );
  });

  it('shows archived_at for wallets get', async () => {
    await writeTestConfig();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ archived_at: ARCHIVED_AT, id: 'wallet-1', name: 'Old' })
    );
    const output = captureStdout();

    await runCli([
      'finance',
      'wallets',
      'get',
      'wallet-1',
      '--json',
      '--no-update-check',
    ]);

    expect(JSON.parse(output())).toMatchObject({
      archived: true,
      archived_at: ARCHIVED_AT,
    });
  });

  it('archives an empty wallet through the wallet PUT', async () => {
    await writeTestConfig();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init) =>
        init?.method === 'PUT'
          ? Response.json({ message: 'success' })
          : Response.json({ balance: 0, id: 'wallet-1', name: 'Cash' })
      );
    captureStdout();

    await runCli([
      'finance',
      'wallets',
      'archive',
      'wallet-1',
      '--json',
      '--no-update-check',
    ]);

    const [url, init] = onlyPutCall(fetchMock);
    expect(url).toBe(WALLET_URL);
    expect(JSON.parse(String(init?.body))).toEqual({
      archived: true,
    });
  });

  it('warns about a remaining balance and archives only with --yes', async () => {
    await writeTestConfig();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init) =>
        init?.method === 'PUT'
          ? Response.json({ message: 'success' })
          : Response.json({
              balance: -250,
              currency: 'USD',
              id: 'wallet-1',
              name: 'Card',
            })
      );
    captureStdout();

    await expect(
      runCli(['finance', 'wallets', 'archive', 'wallet-1', '--no-update-check'])
    ).rejects.toThrow(/Card still has a balance of -250 USD.*--yes/su);
    expect(putCalls(fetchMock)).toHaveLength(0);

    await runCli([
      'finance',
      'wallets',
      'archive',
      'wallet-1',
      '--yes',
      '--no-update-check',
    ]);
    expect(putCalls(fetchMock)).toHaveLength(1);
  });

  it('keeps the original archive time when the wallet is already archived', async () => {
    await writeTestConfig();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({
          archived_at: ARCHIVED_AT,
          balance: 5,
          id: 'wallet-1',
          name: 'Card',
        })
      );
    const output = captureStdout();

    await runCli([
      'finance',
      'wallets',
      'archive',
      'wallet-1',
      '--json',
      '--no-update-check',
    ]);

    expect(putCalls(fetchMock)).toHaveLength(0);
    expect(JSON.parse(output())).toMatchObject({ archived_at: ARCHIVED_AT });
  });

  it('warns when the balance cannot be read', async () => {
    await writeTestConfig();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({ id: 'wallet-1', name: 'Card' })
      );

    await expect(
      runCli(['finance', 'wallets', 'archive', 'wallet-1', '--no-update-check'])
    ).rejects.toThrow(/balance of Card could not be read.*--yes/su);
    expect(putCalls(fetchMock)).toHaveLength(0);
  });

  it('explains the refusal for the workspace default wallet', async () => {
    await writeTestConfig();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) =>
      init?.method === 'PUT'
        ? Response.json(
            {
              code: 'DEFAULT_WALLET_ARCHIVE',
              message:
                'Choose another default wallet before archiving this one',
            },
            { status: 409 }
          )
        : Response.json({ balance: 0, id: 'wallet-1', name: 'Cash' })
    );
    captureStdout();

    await expect(
      runCli(['finance', 'wallets', 'archive', 'wallet-1', '--no-update-check'])
    ).rejects.toThrow(/workspace default wallet for new transactions/u);
  });

  it('unarchives without a balance prompt', async () => {
    await writeTestConfig();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init) =>
        init?.method === 'PUT'
          ? Response.json({ message: 'success' })
          : Response.json({
              archived_at: ARCHIVED_AT,
              balance: 99,
              id: 'wallet-1',
              name: 'Card',
            })
      );
    captureStdout();

    await runCli([
      'finance',
      'wallets',
      'unarchive',
      'wallet-1',
      '--no-update-check',
    ]);

    const [, init] = onlyPutCall(fetchMock);
    expect(JSON.parse(String(init?.body))).toEqual({
      archived: false,
    });
  });

  it('asks in a terminal and stops when the answer is no', async () => {
    const updateWallet = vi.fn();
    const input = {
      client: {
        finance: {
          getWallet: vi.fn(async () => ({ balance: 5, name: 'Card' })),
          updateWallet,
        },
      },
      flags: {},
      json: false,
      positionals: ['finance', 'wallets', 'archive', 'wallet-1'],
      workspaceId: 'ws-1',
    } as unknown as FinanceCommandInput;
    const confirm = vi.fn(async () => false);

    await expect(
      handleWallets(input, 'archive', { canPrompt: () => true, confirm })
    ).rejects.toThrow('Archive cancelled.');
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining('Card still has a balance of 5')
    );
    expect(updateWallet).not.toHaveBeenCalled();
  });
});
