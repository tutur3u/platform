import {
  action,
  arg,
  booth,
  type CommandDef,
  findPlayers,
  flag,
  onOff,
  parseSettingAssignments,
  requiredFlag,
  sid,
  UsageError,
} from './catalog-core';

const NAME_MODES = new Set(['exact', 'normalised', 'folded']);

function nameMode(value: string | undefined) {
  const mode = value ?? 'normalised';
  if (!NAME_MODES.has(mode))
    throw new UsageError('--mode takes exact, normalised or folded.');
  return mode;
}

function ruleId(value: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0)
    throw new UsageError('Rule id must be a positive integer.');
  return id;
}

/** Players, names, spam, booths, screens, settings, audit and recovery. */
export const HALL_COMMANDS: CommandDef[] = [
  // ---------------------------------------------------------------- players
  {
    group: 'players',
    action: 'list',
    availability: 'live',
    call: action('players.list'),
    summary: 'list connected players with room, trust and moderation state',
  },
  {
    group: 'players',
    action: 'find',
    availability: 'live',
    call: action('players.list'),
    usage: '<text>',
    summary: 'find players whose name, sid or room contains <text>',
    view: (result, input) => ({
      players: findPlayers(result, arg(input, 0, 'text')),
    }),
  },
  {
    group: 'players',
    action: 'inspect',
    availability: 'live',
    call: action('players.activity.timeline'),
    usage: '<sid>',
    summary: "show one player's activity timeline (consent-gated by the Hall)",
    build: (input) => ({ sid: sid(input) }),
  },
  {
    group: 'players',
    action: 'mute',
    availability: 'live',
    call: action('players.reactions.set'),
    usage: '<sid>',
    summary: "stop a player's reactions and preset phrases",
    write: { destructive: false },
    build: (input) => ({ sid: sid(input), muted: true }),
  },
  {
    group: 'players',
    action: 'unmute',
    availability: 'live',
    call: action('players.reactions.set'),
    usage: '<sid>',
    summary: "restore a player's reactions",
    write: { destructive: false },
    build: (input) => ({ sid: sid(input), muted: false }),
  },
  {
    group: 'players',
    action: 'ban',
    availability: 'live',
    call: action('players.remove'),
    usage: '<sid> --name <exact display name>',
    summary:
      'remove a player from the Hall and keep them out (the name must match)',
    write: { destructive: true },
    build: (input) => ({
      sid: sid(input),
      removed: true,
      confirmation: requiredFlag(input, 'name'),
    }),
  },
  {
    group: 'players',
    action: 'unban',
    availability: 'live',
    call: action('players.remove'),
    usage: '<sid>',
    summary: 'let a removed player back in',
    write: { destructive: false },
    build: (input) => ({ sid: sid(input), removed: false }),
  },
  {
    group: 'players',
    action: 'trust',
    availability: 'live',
    call: action('players.trusted.set'),
    usage: '<sid> on|off',
    summary:
      'mark a player trusted (exempt from automatic spam holds) or clear it',
    write: { destructive: false },
    build: (input) => ({ sid: sid(input), trusted: onOff(input, 1) }),
  },
  // ---------------------------------------------------------------- names
  {
    group: 'names',
    action: 'rules',
    availability: 'live',
    call: action('moderation.list'),
    summary: 'list display-name block rules and whether the list is enabled',
  },
  {
    group: 'names',
    action: 'block',
    availability: 'live',
    call: action('moderation.edit'),
    usage: '<pattern> [--mode exact|normalised|folded]',
    summary: 'add a blocked-name rule (normalised by default)',
    write: { destructive: false },
    build: (input) => ({
      action: 'add',
      name: arg(input, 0, 'pattern'),
      mode: nameMode(flag(input, 'mode')),
    }),
  },
  {
    group: 'names',
    action: 'edit',
    availability: 'live',
    call: action('moderation.edit'),
    usage: '<rule-id> <pattern> [--mode …]',
    summary: 'change a blocked-name rule',
    write: { destructive: false },
    build: (input) => ({
      action: 'edit',
      id: ruleId(arg(input, 0, 'rule-id')),
      name: arg(input, 1, 'pattern'),
      mode: nameMode(flag(input, 'mode')),
    }),
  },
  {
    group: 'names',
    action: 'unblock',
    availability: 'live',
    call: action('moderation.edit'),
    usage: '<rule-id>',
    summary: 'delete a blocked-name rule',
    write: { destructive: false },
    build: (input) => ({
      action: 'delete',
      id: ruleId(arg(input, 0, 'rule-id')),
    }),
  },
  {
    group: 'names',
    action: 'filter',
    availability: 'live',
    call: action('moderation.edit'),
    usage: 'on|off',
    summary: 'enable or pause the whole name filter',
    write: { destructive: false },
    build: (input) =>
      onOff(input, 0)
        ? { action: 'enable' }
        : { action: 'pause', name: 'PAUSE' },
  },
  {
    group: 'names',
    action: 'whitelist',
    availability: 'live',
    call: action('moderation.whitelist.list'),
    summary: 'list names allowed despite a matching rule',
  },
  {
    group: 'names',
    action: 'allow',
    availability: 'live',
    call: action('moderation.whitelist.add'),
    usage: '<name>',
    summary: 'whitelist one exact display name',
    write: { destructive: false },
    build: (input) => ({ name: arg(input, 0, 'name') }),
  },
  {
    group: 'names',
    action: 'disallow',
    availability: 'live',
    call: action('moderation.whitelist.remove'),
    usage: '<name>',
    summary: 'remove a name from the whitelist',
    write: { destructive: false },
    build: (input) => ({ name: arg(input, 0, 'name') }),
  },
  {
    group: 'names',
    action: 'check',
    availability: 'pending',
    owner: 'H3',
    call: action('moderation.check'),
    usage: '<name>',
    summary: 'show which rule, if any, a display name would hit',
    build: (input) => ({ name: arg(input, 0, 'name') }),
  },
  // ---------------------------------------------------------------- spam
  {
    group: 'spam',
    action: 'status',
    availability: 'live',
    call: action('settings.read'),
    summary:
      'show the spam-relevant switches (reactions, room switch, entry code)',
    view: (result) =>
      pick(result, [
        'reactions',
        'roomSwitch',
        'requireCode',
        'open',
        'playerCallbacks',
      ]),
  },
  {
    group: 'spam',
    action: 'reactions',
    availability: 'live',
    call: action('settings.update'),
    usage: 'on|off',
    summary: 'turn all Hall reactions and preset phrases on or off',
    write: { destructive: false },
    build: (input) => ({ reactions: onOff(input, 0) }),
  },
  {
    group: 'spam',
    action: 'quiet',
    availability: 'live',
    call: action('settings.update'),
    usage: 'on|off',
    summary:
      'on: stop reactions, room switching and uncoded entry in one change; off: restore them',
    write: { destructive: false },
    build: (input) => {
      const on = onOff(input, 0);
      return { reactions: !on, roomSwitch: !on, requireCode: on };
    },
  },
  // ---------------------------------------------------------------- booths
  {
    group: 'booths',
    action: 'posters',
    availability: 'live',
    call: action('posters.list'),
    summary: 'list booth posters and which one is active',
  },
  {
    group: 'booths',
    action: 'audio',
    availability: 'live',
    call: action('audio.list'),
    summary: 'list booth audio and which one is active',
  },
  {
    group: 'booths',
    action: 'reset-poster',
    availability: 'live',
    call: action('posters.revert'),
    usage: '<booth>',
    summary: 'revert a booth to its default poster',
    write: { destructive: true },
    build: (input) => ({ booth: booth(input) }),
  },
  {
    group: 'booths',
    action: 'reset-audio',
    availability: 'live',
    call: action('audio.revert'),
    usage: '<booth>',
    summary: 'revert a booth to its default audio',
    write: { destructive: true },
    build: (input) => ({ booth: booth(input) }),
  },
  {
    group: 'booths',
    action: 'hide',
    availability: 'pending',
    owner: 'H3',
    call: action('booths.visibility.set'),
    usage: '<booth>',
    summary: 'hide a booth from the Hall',
    write: { destructive: true },
    build: (input) => ({ booth: booth(input), hidden: true }),
  },
  {
    group: 'booths',
    action: 'show',
    availability: 'pending',
    owner: 'H3',
    call: action('booths.visibility.set'),
    usage: '<booth>',
    summary: 'show a hidden booth again',
    write: { destructive: false },
    build: (input) => ({ booth: booth(input), hidden: false }),
  },
  // ---------------------------------------------------------------- screens
  {
    group: 'screens',
    action: 'list',
    availability: 'allowlist',
    call: action('screens.list'),
    summary: 'list spectator screens and their state',
  },
  {
    group: 'screens',
    action: 'rotate',
    availability: 'allowlist',
    call: action('screens.rotate'),
    usage: '<screen-id>',
    summary: 'issue a new key for a screen (the old key stops working)',
    write: { destructive: true },
    build: (input) => ({ id: arg(input, 0, 'screen-id') }),
  },
  {
    group: 'screens',
    action: 'revoke',
    availability: 'allowlist',
    call: action('screens.revoke'),
    usage: '<screen-id>',
    summary: 'revoke a screen',
    write: { destructive: true },
    build: (input) => ({ id: arg(input, 0, 'screen-id') }),
  },
  {
    group: 'screens',
    action: 'push',
    availability: 'pending',
    owner: 'H4',
    call: action('screens.push'),
    usage: '<preset-id>',
    summary: 'show a preset announcement on every screen',
    write: { destructive: false },
    build: (input) => ({ preset: arg(input, 0, 'preset-id') }),
  },
  {
    group: 'screens',
    action: 'reset',
    availability: 'pending',
    owner: 'H4',
    call: action('screens.reset'),
    usage: '<screen-id|ALL>',
    summary: 'force screens to reconnect and reload',
    write: { destructive: false },
    build: (input) => ({ id: arg(input, 0, 'screen-id') }),
  },
  // ---------------------------------------------------------------- settings, audit, recovery
  {
    group: 'settings',
    action: 'get',
    availability: 'live',
    call: action('settings.read'),
    summary: 'show every Hall switch',
  },
  {
    group: 'settings',
    action: 'set',
    availability: 'live',
    call: action('settings.update'),
    usage: 'key=value…',
    summary:
      'change Hall switches (open, requireCode, consolidate, roomSwitch, …)',
    write: { destructive: false },
    build: (input) => parseSettingAssignments(input.args),
  },
  {
    group: 'hall',
    action: 'close',
    availability: 'live',
    call: action('settings.update'),
    summary: 'close the Hall to new entries',
    write: { destructive: true },
    build: () => ({ open: false }),
  },
  {
    group: 'hall',
    action: 'open',
    availability: 'live',
    call: action('settings.update'),
    summary: 'open the Hall',
    write: { destructive: false },
    build: () => ({ open: true }),
  },
  {
    group: 'audit',
    action: 'list',
    availability: 'live',
    call: action('audit.list'),
    summary: 'list the Hall control audit (actor, action, time)',
  },
  {
    group: 'recover',
    action: 'health',
    availability: 'live',
    call: action('health.read'),
    summary: 'shard pings, storage, error rate and Worker version',
  },
  {
    group: 'recover',
    action: 'mix',
    availability: 'live',
    call: action('players.mix'),
    summary: 'players per room and shard',
  },
  {
    group: 'recover',
    action: 'restart-room',
    availability: 'pending',
    owner: 'H4',
    call: action('recover.room'),
    usage: '<room-index>',
    summary: 'restart one room object; players reconnect to another room',
    write: { destructive: true },
    build: (input) => ({ room: intFlagFromArg(arg(input, 0, 'room-index')) }),
  },
  {
    group: 'recover',
    action: 'restart-shard',
    availability: 'pending',
    owner: 'H4',
    call: action('recover.shard'),
    usage: '<shard-index>',
    summary: 'restart one player shard',
    write: { destructive: true },
    build: (input) => ({ shard: intFlagFromArg(arg(input, 0, 'shard-index')) }),
  },
  {
    group: 'recover',
    action: 'version',
    availability: 'pending',
    owner: 'H4',
    call: action('version.read'),
    summary: 'active and previous Worker versions',
  },
  {
    group: 'recover',
    action: 'rollback',
    availability: 'pending',
    owner: 'H4',
    call: action('version.rollback'),
    usage: '<version-id>',
    summary: 'roll the Hall Worker back to a previous version',
    write: { destructive: true },
    build: (input) => ({ version: arg(input, 0, 'version-id') }),
  },
];

function intFlagFromArg(value: string) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 1023)
    throw new UsageError('Index must be an integer from 0 to 1023.');
  return number;
}

export function pick(result: unknown, keys: string[]) {
  const source =
    result && typeof result === 'object' && 'settings' in result
      ? (result as { settings: unknown }).settings
      : result;
  if (!source || typeof source !== 'object') return source;
  return Object.fromEntries(
    keys
      .filter((key) => key in source)
      .map((key) => [key, (source as Record<string, unknown>)[key]])
  );
}
