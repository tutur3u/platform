import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvalidFlagError, parseArgs } from './args';
import { runCli } from './commands';
import { boolFlag, strFlag } from './finance-instruments-flags';
import { financeInstrumentsHelp } from './help-finance-instruments';
import { resolveArgumentFlags } from './resolve-argument-flags';

const parse = (...words: string[]) => parseArgs(words, resolveArgumentFlags);
const namesIn = (text: string) =>
  [...text.matchAll(/--([a-z][a-z-]*)/gu)].map((match) => match[1]!);

describe('options of ttr finance instruments', () => {
  it('accepts every option its help names', () => {
    const names = namesIn(
      [
        ...financeInstrumentsHelp.options!,
        ...financeInstrumentsHelp.examples!,
        ...financeInstrumentsHelp.commands!,
      ].join('\n')
    );
    expect(names.length).toBeGreaterThan(30);
    for (const name of names) {
      expect(
        parse('finance', 'instruments', `--${name}=x`).flags,
        name
      ).toEqual({ [name]: 'x' });
    }
  });

  it('accepts every option the command reads', async () => {
    const source = await readFile(
      new URL('./finance-instruments.ts', import.meta.url),
      'utf8'
    );
    const names = [
      ...source.matchAll(/\b(?:str|num|bool)Flag\(\s*flags,([^)]*)\)/gu),
    ].flatMap((call) =>
      [...call[1]!.matchAll(/'([a-z-]+)'/gu)].map((match) => match[1]!)
    );
    expect(names.length).toBeGreaterThan(40);
    for (const name of names) {
      expect(() =>
        parse('finance', 'instruments', `--${name}=x`)
      ).not.toThrow();
    }
  });

  it('keeps them unknown to other commands, and typos refused', () => {
    expect(() => parse('finance', 'certificates', '--qty=3')).not.toThrow();
    for (const words of [
      ['finance', 'transactions', '--date=2026-01-10'],
      ['wiki', '--qty=3'],
      ['finance', 'instruments', '--price-payed=3'],
    ]) {
      expect(() => parse(...words)).toThrow(InvalidFlagError);
    }
  });

  it('refuses an option without a usable value', () => {
    expect(() => strFlag({ seller: true }, 'seller')).toThrow('--seller');
    expect(() => strFlag({ seller: ' ' }, 'seller')).toThrow('--seller');
    expect(() => boolFlag({ confidential: 'yes' }, 'confidential')).toThrow(
      '--confidential'
    );
    expect(boolFlag({ confidential: 'false' }, 'confidential')).toBe(false);
    expect(boolFlag({ confidential: 'true' }, 'confidential')).toBe(true);
  });
});

describe('ttr finance instruments from the command line', () => {
  let dir = '';
  let stderr = '';
  const run = (...words: string[]) =>
    runCli(['finance', 'instruments', ...words, '--json', '--no-update-check']);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ttr-instruments-'));
    await writeFile(
      join(dir, 'config.json'),
      JSON.stringify({
        baseUrl: 'https://tuturuuu.com',
        currentWorkspaceId: 'ws-1',
        session: { accessToken: 'access-token', refreshToken: 'refresh-token' },
      })
    );
    vi.stubEnv('TUTURUUU_CONFIG', join(dir, 'config.json'));
    vi.stubEnv('ENABLE_FINANCE_INSTRUMENTS', 'true');
    stderr = '';
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => {
      stderr += String(text);
      return true;
    });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(dir, { force: true, recursive: true });
  });

  it('sends a lot with its price and tier', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ id: 'lot-1' }));
    await run(
      ...['lots', 'add', '--product', 'p-1', '--qty', '3'],
      ...['--date', '2026-01-10', '--price-paid', '304500000', '--tier', 'T2']
    );
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(String(url)).toContain('/finance/instruments/lots');
    expect(JSON.parse(String(init!.body))).toMatchObject({
      price_paid: 304_500_000,
      product_id: 'p-1',
      purchase_date: '2026-01-10',
      quantity: 3,
      tier_index: 1,
    });
  });

  it('sends nothing for an option without its value', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await expect(
      run(
        ...['lots', 'add', '--product', 'p-1', '--qty', '3'],
        ...['--date', '2026-01-10', '--from-wallet']
      )
    ).rejects.toThrow('--from-wallet');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stderr).not.toContain('may already be recorded');
  });
});
