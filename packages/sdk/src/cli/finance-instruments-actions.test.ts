import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './commands';
import { instrumentActions } from './finance-instruments-actions';

/** Splits code at each `if (<name> === '<value>') {` of one nesting level. */
function blocks(code: string, name: string, indent: string) {
  const parts = code.split(
    new RegExp(`^${indent}if \\(${name} === '([a-z-]+)'\\) \\{$`, 'mu')
  );
  return parts
    .slice(1)
    .flatMap((part, index) =>
      index % 2 === 0 ? [[part, parts[index + 2]!] as const] : []
    );
}

/** The option names an action's code reads, one entry per option. */
function optionsIn(code: string) {
  const read = [
    ...code.matchAll(/\b(?:str|num|bool)Flag\(\s*flags,([^)]*)\)/gu),
  ].map((call) =>
    [...call[1]!.matchAll(/'([a-z-]+)'/gu)].map((match) => match[1]!)
  );
  if (code.includes('pricePaidFlag(flags)')) read.push(['price-paid']);
  if (code.includes('tierFlag(flags)')) read.push(['tier']);
  if (/\bsendWithRequestId\(/u.test(code)) read.push(['id']);
  if (code.includes('confirmVoid(')) read.push(['yes']);
  return [...new Set(read.map((names) => names.join(' ')))].sort();
}

describe('options of each certificate action', () => {
  it('lists exactly what the code of the action reads', async () => {
    const source = await readFile(
      new URL('./finance-instruments.ts', import.meta.url),
      'utf8'
    );
    const code = source.slice(source.indexOf('export async function handle'));
    const found = blocks(code, 'section', '  ').flatMap(([section, body]) => {
      const actions = blocks(body, 'sub', '    ');
      return actions.length === 0
        ? [[section, optionsIn(body)] as const]
        : actions.map(
            ([sub, text]) => [`${section} ${sub}`, optionsIn(text)] as const
          );
    });
    expect(Object.fromEntries(found)).toEqual(
      Object.fromEntries(
        Object.entries(instrumentActions).map(([name, { options }]) => [
          name,
          options.map((names) => names.join(' ')).sort(),
        ])
      )
    );
  });
});

describe('an option or word the action does not use', () => {
  const LOT = 'lots add --product p-1 --qty 3 --date 2026-01-10';
  const SALE = '--date 2026-06-10 --counterparty Buyer --to-wallet w-1 --yes';
  let dir = '';
  let requests: ReturnType<typeof vi.spyOn>;
  const run = (command: string) =>
    runCli([
      'finance',
      'instruments',
      ...command.split(' '),
      '--json',
      '--no-update-check',
    ]);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ttr-actions-'));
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
    requests = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ id: 'lot-1' }));
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(dir, { force: true, recursive: true });
  });

  it.each([
    [`lots sell lot-1 --all --qty 2 ${SALE}`, 'does not use --qty'],
    [`lots sell lot-1 --one --qty 3 ${SALE}`, 'does not use --qty'],
    [`lots sell lot-1 lot-2 --all ${SALE}`, 'does not use "lot-2"'],
    [`${LOT} --amount 304500000`, 'does not use --amount'],
    [`${LOT} --received 304500000`, 'does not use --received'],
    [`${LOT} --wallet w-1`, 'does not use --wallet'],
    [`${LOT} --to-wallet w-1`, 'does not use --to-wallet'],
    [`${LOT} --quantity 30`, '--qty and --quantity mean the same'],
    [`${LOT} --purchase-date 2026-01-11`, '--date and --purchase-date'],
    [`${LOT} --workspace ws-1 --ws ws-2`, '--workspace and --ws'],
    ['lots void lot-1 --sale s-1 --yes', 'does not use --sale'],
    ['coupons add lot-1 --date 2026-03-10 --amount 4000 --qty 3', '--qty'],
    ['value lot-1 --date 2026-06-10', 'does not use --date'],
  ])('refuses %s before any request', async (command, message) => {
    await expect(run(command)).rejects.toThrow(message);
    expect(requests).not.toHaveBeenCalled();
  });

  it('sends the same lot without it', async () => {
    await run(`${LOT} --workspace ws-1`);
    expect(requests).toHaveBeenCalled();
  });
});
