import type { TuturuuuUserClient } from '../platform';
import type { FlagValue } from './args';
import { type CliConfig, writeCliConfig } from './config';
import { render } from './render';
import { selectBoardId } from './selection';

/** Moves a board to the trash; `--permanent` deletes one that is there. */
export async function runBoardDeleteCliCommand({
  client,
  config,
  firstId,
  flags,
  group,
  json,
  workspaceId,
}: {
  client: TuturuuuUserClient;
  config: CliConfig;
  firstId?: string;
  flags: Record<string, FlagValue>;
  group: string;
  json: boolean;
  workspaceId: string;
}) {
  // A value here is a board id that would otherwise be ignored in favor of the
  // selected board.
  if (typeof flags.permanent === 'string') {
    throw new Error('Usage: ttr boards delete [id] --permanent');
  }

  const selection = firstId
    ? { boardId: firstId, config }
    : await selectBoardId(client, config, workspaceId, flags, json);
  await writeCliConfig({
    ...selection.config,
    currentBoardId: undefined,
    currentListId: undefined,
    currentTaskId: undefined,
  });
  render(
    flags.permanent
      ? await client.tasks.deleteBoard(workspaceId, selection.boardId)
      : await client.tasks.updateBoard(workspaceId, selection.boardId, {
          deleted: true,
        }),
    { group, json }
  );
}
