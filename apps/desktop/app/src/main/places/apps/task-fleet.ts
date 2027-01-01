import type { Fields } from '../../../shared/places/contract.ts';
import { isUuid, NotValid, type PlaceList } from '../app.ts';
import { NoWord, Said } from '../ask.ts';

type Item = Record<string, unknown>;
const object = (item: unknown): item is Item =>
  !!item && typeof item === 'object' && !Array.isArray(item);
const items = (value: unknown): Item[] =>
  Array.isArray(value) ? value.filter(object) : [];
const text = (value: unknown, limit = 128) =>
  typeof value === 'string' ? value.trim().slice(0, limit) : '';

/** A display code never identifies the task in a request. */
function codeOf(row: Item): string {
  const number = row.display_number;
  const prefix = text(row.ticket_prefix, 24);
  if (text(row.external_key)) return text(row.external_key);
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1)
    return '';
  return prefix ? `${prefix}-${number}` : String(number);
}

function ownerOf(row: Item, label: string): string {
  const agents = items(row.virtual_assignees)
    .filter((one) => one.kind === 'agent' && text(one.key))
    .sort((a, b) => Number(a.position) - Number(b.position));
  const person = items(row.assignees)[0];
  return label || text(agents[0]?.key) || text(person?.display_name);
}

/** Keep structured metadata. Notes, addresses and agent payloads stay out. */
export function fleetFields(row: Item): Fields {
  if (row.is_personal_external === true) return { fleetExternal: true };
  const labels = items(row.labels).map((one) => text(one.name));
  const label = (prefix: string) =>
    labels
      .find((one) => one.toLowerCase().startsWith(prefix))
      ?.slice(prefix.length)
      .trim() || '';
  const owner = ownerOf(row, label('owner:'));
  const state = (text(row.fleet_status) || label('state:'))
    .toLowerCase()
    .replace(/[ -]/g, '_');
  const flagged =
    labels.some((name) => name.toLowerCase() === 'needs-user') ||
    state === 'needs_user';
  const needs =
    typeof row.needs_user === 'boolean'
      ? row.needs_user
      : flagged
        ? true
        : null;
  const updated = Date.parse(text(row.updated_at));
  const code = codeOf(row);
  const blocked =
    state === 'blocked' ||
    !!text(row.blocked_reason) ||
    (object(row.relationship_summary) &&
      Number(row.relationship_summary.blocked_by_count) > 0);
  return {
    ...(code && { fleetCode: code }),
    ...(owner && { fleetOwner: owner }),
    ...(Number.isFinite(updated) && { fleetUpdated: updated }),
    ...(needs !== null && { fleetNeeds: needs }),
    ...(blocked && { fleetBlocked: true }),
    ...([
      'running',
      'review',
      'waiting_review',
      'in_review',
      'ci_running',
      'waiting_ci',
      'queued',
    ].includes(state) && { fleetState: state }),
  };
}

/** A reference is a label, never an address the page could visit. */
function reference(link: Item): string | null {
  if (link.kind !== 'link' || typeof link.url !== 'string') return null;
  try {
    const url = new URL(link.url);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null;
    if (url.hostname !== 'github.com') return 'link';
    const match =
      /^\/[^/]+\/[^/]+\/(pull|actions\/runs|commit)\/([a-f\d]+)\/?$/i.exec(
        url.pathname
      );
    if (!match) return 'link';
    if (match[1] === 'commit') return match[2]?.slice(0, 12) || 'link';
    if (!/^\d{1,18}$/.test(match[2] ?? '')) return 'link';
    return match[1] === 'pull' ? `PR #${match[2]}` : `#${match[2]}`;
  } catch {
    return null;
  }
}

/**
 * One click reads one task under the ordinary Tasks permission check. A task
 * moved between boards or lists must be selected again. No last-copy entry.
 */
export const fleetTask: PlaceList = {
  given: { task: 'id', board: 'id', list: 'id' },
  async run(ask, { task, board, list }) {
    if (!ask.isPersonal || !isUuid(task) || !isUuid(board) || !isUuid(list))
      throw new NotValid('task');
    let data: unknown;
    try {
      data = await ask('task', { task });
    } catch (error) {
      // A single missing task says nothing about access to the workspace.
      if (error instanceof Said && [404, 410].includes(error.status))
        return { rows: [], next: null };
      throw error;
    }
    if (
      !object(data) ||
      data.taskWsId !== ask.workspace ||
      data.taskWorkspacePersonal !== true ||
      !object(data.task)
    )
      throw new NoWord('Not a personal workspace task');
    const row = data.task;
    if (
      row.id !== task ||
      row.board_id !== board ||
      row.list_id !== list ||
      row.deleted_at ||
      row.closed_at ||
      row.completed_at ||
      row.completed === true ||
      row.list_status === 'done' ||
      row.list_status === 'closed' ||
      row.is_personal_external === true
    )
      throw new NoWord('The task is no longer here');
    const fields = fleetFields(row);
    if (fields.fleetNeeds === true)
      fields.reason = text(row.needs_user_reason, 1024);
    if (fields.fleetBlocked === true)
      fields.blocker = text(row.blocked_reason, 1024);
    if (Array.isArray(row.task_resources)) {
      const evidence = items(row.task_resources)
        .map(reference)
        .filter((item) => item !== null);
      fields.evidence = evidence.length;
      fields.references = evidence
        .filter((item) => item !== 'link')
        .slice(0, 3)
        .join(' · ');
    }
    return { rows: [{ kind: 'fleetTask', id: task, fields }], next: null };
  },
};
