import type { CommandDef } from './catalog-core';
import { HALL_COMMANDS } from './catalog-hall';
import { OPS_COMMANDS } from './catalog-ops';
import { VOTE_COMMANDS } from './catalog-votes';

export const EDUFEST_COMMANDS: readonly CommandDef[] = [
  ...HALL_COMMANDS,
  ...OPS_COMMANDS,
  ...VOTE_COMMANDS,
];

/** Groups handled by the runner itself rather than the catalog. */
export const BUILTIN_GROUPS = [
  'commands',
  'help',
  'incident',
  'login',
  'logout',
  'status',
  'whoami',
] as const;

export function findCommand(group: string, action: string | undefined) {
  return EDUFEST_COMMANDS.find(
    (command) => command.group === group && command.action === action
  );
}

export function listCommands() {
  return EDUFEST_COMMANDS.map((command) => ({
    command: `ttr edufest ${command.group} ${command.action}${command.usage ? ` ${command.usage}` : ''}`,
    availability: command.availability,
    owner: command.owner,
    serverAction:
      command.call.kind === 'action'
        ? command.call.name
        : `voting-${command.call.kind}`,
    write: command.write
      ? command.write.destructive
        ? 'destructive'
        : 'change'
      : 'read',
    summary: command.summary,
  }));
}
