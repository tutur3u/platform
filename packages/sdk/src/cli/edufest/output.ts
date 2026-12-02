import { SETTING_TYPES } from './catalog-core';

export function cleanServerText(value: string) {
  return value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '');
}

type Shape =
  | string
  | { [field: string]: Shape }
  | ((value: unknown) => unknown);

function project(value: unknown, shape: Shape): unknown {
  if (typeof shape === 'function') return shape(value);
  if (typeof shape === 'string') {
    if (typeof value === 'string') return cleanServerText(value);
    if (typeof value === 'boolean' || value === null) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    return;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(shape).flatMap(([key, field]) => {
      if (!Object.hasOwn(value, key)) return [];
      const safe = project((value as Record<string, unknown>)[key], field);
      return safe === undefined ? [] : [[key, safe]];
    })
  );
}

const fields = (names: string) =>
  Object.fromEntries(names.split(' ').map((name) => [name, 'scalar']));

function list(shape: Shape) {
  return (value: unknown) =>
    Array.isArray(value) ? value.map((item) => project(item, shape)) : [];
}

const settings = fields(Object.keys(SETTING_TYPES).join(' '));
const player = fields('sid name room trusted removed muted online');
const audit = fields('at actor action target outcome');
const booth = fields(
  'id booth count votes online inPerson total name hidden active updatedAt'
);
const period = fields(
  'id name startsAt endsAt open active status total revision'
);
const version = fields('id tag timestamp deployedAt versionId versionSince');
const boothList = list(booth);

function boothCounts(value: unknown) {
  if (Array.isArray(value)) return boothList(value);
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, row]) =>
      /^b\d{2}$/u.test(key)
        ? [
            [
              key,
              typeof row === 'number'
                ? project(row, 'scalar')
                : project(row, booth),
            ],
          ]
        : []
    )
  );
}

const voteCounts = {
  ...fields('total at checksum online inPerson counted period periodId'),
  booths: boothCounts,
  rows: boothList,
};
const health = {
  ...fields(
    'ok at checkedAt errorRate15m errors15m requests15m healthy sqlBytes insightsOn'
  ),
  directory: fields('ok bytes'),
  version,
  worker: { ...version, ...fields('requests5m errors5m') },
  shards: { ...fields('total reachable bytes'), ok: list('scalar') },
  rooms: fields('open reporting total'),
};
const votingWindow = {
  ...fields('revision phase accepting opensAt closesAt endsAt enforced now'),
  effective: fields(
    'revision phase accepting opensAt closesAt endsAt enforced now'
  ),
};
const playerResult = {
  ...player,
  players: list(player),
  player,
  rows: list(player),
};
const rule = fields(
  'id mode pattern enabled reason name allowed blocked matched'
);
const ops = {
  ...fields('access lockdown mode rev revision'),
  kills: (value: unknown) =>
    Array.isArray(value)
      ? list('scalar')(value)
      : project(
          value,
          fields(
            'voting reactions emotes likes roster roomSwitch uploads guestAdmission names screens'
          )
        ),
  blockedNets: list(fields('net until')),
  hidden: list('scalar'),
  limits: fields(
    'messageRatePerSec messageBurst maxDrops maxConnectionsPerIp reactRatePerSec voteRatePerSec connectBurst'
  ),
};

const actionShapes: Record<string, Shape> = {
  'audit.list': { rows: list(audit) },
  'audio.list': { booths: boothCounts, rows: boothList },
  'changes.list': {
    rows: list(fields('id kind status at')),
    changes: list(fields('id kind status at')),
  },
  'health.read': health,
  'integrity.read': {
    ...voteCounts,
    ...fields('ok consistent mismatches checked stored expected'),
  },
  'moderation.check': { ...rule, rule },
  'moderation.list': { rules: list(rule), rows: list(rule) },
  'moderation.whitelist.list': { names: list('scalar'), rows: list(rule) },
  'ops.audit.tail': { rows: list(audit) },
  'ops.state': ops,
  'periods.health': {
    ...period,
    generatedAt: 'scalar',
    active: (value: unknown) =>
      value === null
        ? null
        : project(value, { ...period, ...fields('kind label') }),
    status: (value: unknown) =>
      value === null ? null : project(value, votingWindow),
    lastEnded: fields('id kind label complete'),
    checks: {
      ...fields('singleActive shardsComplete outsideWindow pendingClaims'),
      lateShards: list('scalar'),
    },
    totals: fields('online inPerson counted total votes'),
  },
  'players.activity.timeline': {
    ...player,
    events: list(fields('at kind room')),
    player,
  },
  'players.list': playerResult,
  'players.lookup': playerResult,
  'players.mix': {
    ...fields(
      'total active15m removed online guests signedIn tuturuuu code guest new24h checkedAt'
    ),
    rooms: list(fields('id room count players active')),
    shards: list(fields('id shard count players active')),
  },
  'posters.list': { booths: boothCounts, rows: boothList },
  'scoring.lock.read': fields(
    'locked enabled on revision at since pendingUnlock'
  ),
  'scoring.read': voteCounts,
  'screens.list': {
    screens: list(fields('id name active lastSeenAt status')),
    rows: list(fields('id name active lastSeenAt status')),
  },
  'settings.read': { ...settings, settings },
  'snapshots.list': {
    rows: list(fields('id at checksum total')),
    snapshots: list(fields('id at checksum total')),
  },
  'version.read': { ...version, version },
  'votes.status': {
    ...voteCounts,
    ...fields('locked'),
    pending: (value: unknown) =>
      value === null || typeof value === 'boolean'
        ? value
        : project(value, fields('id at status booth')),
  },
  'votes.tally': voteCounts,
};

export function projectAction(action: string, value: unknown) {
  if (Array.isArray(value)) {
    if (action === 'players.list' || action === 'players.lookup')
      return list(player)(value);
    if (action === 'audit.list' || action === 'ops.audit.tail')
      return list(audit)(value);
  }
  return project(value, actionShapes[action] ?? {});
}

export function projectWindow(value: unknown) {
  return project(value, votingWindow);
}

export function projectMonitor(value: unknown) {
  return project(value, voteCounts);
}

export function projectSession(value: unknown) {
  return project(value, {
    ...fields('role level expiresAt'),
    user: fields('id email'),
    actions: list('scalar'),
  });
}

export function projectMutation(action: string, value: unknown) {
  if (action === 'screens.rotate') return undefined;
  if (action.startsWith('voting-window.')) return projectWindow(value);
  return project(value, {
    ...fields('ok applied changed revision started'),
    ...(action === 'settings.update' ? { settings } : {}),
  });
}
