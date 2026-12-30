import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from './commands';

const api = 'https://tasks.example.test';
const boardId = '11111111-1111-4111-8111-111111111111';
const url = `${api}/api/v1/workspaces/team/task-boards/${boardId}`;
const fetch = vi.fn<typeof globalThis.fetch>();
let configDir: string;
let configPath: string;

beforeEach(async () => {
  configDir = await mkdtemp(join(tmpdir(), 'ttr-board-delete-'));
  configPath = join(configDir, 'config.json');
  await writeFile(
    configPath,
    JSON.stringify({
      baseUrl: api,
      tasksBaseUrl: api,
      currentWorkspaceId: 'team',
      currentBoardId: 'saved-board',
      session: { accessToken: 'test-token', refreshToken: 'test-refresh' },
    })
  );
  fetch.mockReset().mockRejectedValue(new Error('Unexpected API request'));
  vi.stubEnv('TUTURUUU_CONFIG', configPath);
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(configDir, { recursive: true, force: true });
});

function run(...args: string[]) {
  return runCli(['boards', 'delete', ...args, '--no-update-check']);
}

it('moves a board to the trash and clears the selection', async () => {
  fetch.mockResolvedValueOnce(Response.json({ message: 'success' }));

  await run(boardId);

  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    url,
    expect.objectContaining({
      body: JSON.stringify({ deleted: true }),
      method: 'PUT',
    })
  );
  expect(JSON.parse(await readFile(configPath, 'utf8'))).not.toHaveProperty(
    'currentBoardId'
  );
});

it('deletes a board for good only with --permanent', async () => {
  fetch.mockResolvedValueOnce(Response.json({ message: 'success' }));

  await run(boardId, '--permanent');

  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    url,
    expect.objectContaining({ method: 'DELETE' })
  );
});

it.each([['--permanent', boardId], [`--permanent=${boardId}`]])(
  'refuses a value for --permanent without sending anything (%j)',
  async (...args) => {
    await expect(run(...args)).rejects.toThrow(
      'Usage: ttr boards delete [id] --permanent'
    );
    expect(fetch).not.toHaveBeenCalled();
  }
);
