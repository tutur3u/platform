import 'server-only';
import { resolveOfficeAccess } from '@tuturuuu/wiki-core/source';
import { z } from 'zod';
import { MeetCallAccessError } from '../../lib/call-access';
import {
  WORKSPACE_ITEM_APPS,
  WORKSPACE_ITEM_KINDS,
  WORKSPACE_ITEM_PAIRS,
  type WorkspaceItemApp,
  type WorkspaceItemKind,
} from '../../lib/workspace-item';
import {
  isDocsHeld,
  workspaceItemRefusal,
  workspaceItemUnavailable,
} from './link';
import * as list from './picker-queries';
import * as q from './queries';

/** Rows per page (and the Tasks owner's limit). */
export const WORKSPACE_ITEM_PAGE_SIZE = 50;
const MAX_OFFSET = 1000;
const DAY_MS = 86_400_000;

export const workspaceItemPickerQuerySchema = z
  .strictObject({
    app: z.enum(WORKSPACE_ITEM_APPS),
    kind: z.enum(WORKSPACE_ITEM_KINDS).optional(),
    q: z.string().trim().max(100).optional(),
    cursor: z
      .string()
      .regex(/^\d{1,4}$/u)
      .transform(Number)
      .pipe(z.number().int().min(0).max(MAX_OFFSET))
      .optional(),
  })
  .refine(
    (value) =>
      !value.kind ||
      (WORKSPACE_ITEM_PAIRS[value.app] as readonly string[]).includes(
        value.kind
      ),
    { message: 'Unsupported app and item kind' }
  );

export type WorkspaceItemPickerQuery = z.infer<
  typeof workspaceItemPickerQuerySchema
>;

export interface WorkspaceItemPickerPage {
  wsId: string;
  rows: list.PickerRow[];
  nextCursor?: string;
}

export interface WorkspaceItemPickerInput {
  actorId: string;
  /** The meeting's workspace: the only workspace the picker lists. */
  wsId: string;
  /** Allowed to run activities (the instances route's own check). */
  canManage: boolean;
  query: WorkspaceItemPickerQuery;
  now?: Date;
}

type Gate = 'ok' | 'refuse' | 'unavailable';

async function gate(
  app: WorkspaceItemApp,
  wsId: string,
  userId: string
): Promise<Gate> {
  if (app === 'tasks')
    return (await q.canReadTasks(wsId, userId)) ? 'ok' : 'refuse';
  if (app === 'sheets' || app === 'slides') {
    const kind = app === 'sheets' ? 'sheet' : 'slides';
    return (await q.officeKindEnabled(wsId, kind)) ? 'ok' : 'unavailable';
  }
  if (!(await q.isWorkspaceMember(wsId, userId))) return 'refuse';
  const permission = app === 'docs' ? 'manage_documents' : 'manage_calendar';
  return (await q.hasWorkspacePermission(wsId, userId, permission))
    ? 'ok'
    : 'refuse';
}

async function readPage(
  input: WorkspaceItemPickerInput,
  kind: WorkspaceItemKind,
  page: list.PageInput
): Promise<{ rows: list.PickerRow[]; more: boolean }> {
  const { app } = input.query;
  const paged = (rows: list.PickerRow[]) => ({
    rows: rows.slice(0, page.limit),
    more: rows.length > page.limit,
  });
  if (app === 'docs') return paged(await list.listDocuments(page));
  if (app === 'tasks') return paged(await list.listTasks(page));
  if (app === 'calendar') {
    if (kind === 'agenda')
      return paged(
        page.offset === 0 ? [{ itemId: input.wsId, title: '' }] : []
      );
    const now = (input.now ?? new Date()).getTime();
    return paged(
      await list.listCalendarEvents({
        ...page,
        from: new Date(now - DAY_MS).toISOString(),
        to: new Date(now + 30 * DAY_MS).toISOString(),
      })
    );
  }
  const fetched = await list.listOfficeItems({
    ...page,
    kind: app === 'sheets' ? 'sheet' : 'slides',
  });
  const items = fetched.slice(0, page.limit);
  const member = await q.isWorkspaceMember(input.wsId, input.actorId);
  const canManageDocuments =
    member &&
    (await q.hasWorkspacePermission(
      input.wsId,
      input.actorId,
      'manage_documents'
    ));
  const roles = await list.listOfficeRoles(
    input.actorId,
    items.map((item) => item.id)
  );
  const rows = items.flatMap((item) =>
    resolveOfficeAccess(item.visibility, {
      authenticated: true,
      workspaceMember: member,
      canManageDocuments,
      spaceRole: roles.get(item.id) ?? null,
      viaShareToken: false,
    }).canRead
      ? [{ itemId: item.id, title: item.title ?? '' }]
      : []
  );
  return { rows, more: fetched.length > page.limit };
}

/**
 * Lists items the actor may share from the meeting's workspace. Every refusal
 * (not a manager, personal workspace of someone else, owning-app check failed)
 * is the same 403; Docs while held (checked first, for every caller), an
 * office kind whose flag is off, or a failed read is 503.
 */
export async function listWorkspaceItemsForPicker(
  input: WorkspaceItemPickerInput
): Promise<WorkspaceItemPickerPage> {
  if (isDocsHeld(input.query)) throw workspaceItemUnavailable();
  if (!input.canManage) throw workspaceItemRefusal();
  const { app } = input.query;
  const kind =
    input.query.kind ?? (WORKSPACE_ITEM_PAIRS[app][0] as WorkspaceItemKind);
  const offset = input.query.cursor ?? 0;
  const term = input.query.q ?? '';
  try {
    const workspace = await q.readWorkspace(input.wsId);
    if (
      !workspace ||
      (workspace.personal && workspace.creatorId !== input.actorId)
    )
      throw workspaceItemRefusal();
    const verdict = await gate(app, input.wsId, input.actorId);
    if (verdict === 'refuse') throw workspaceItemRefusal();
    if (verdict === 'unavailable') throw workspaceItemUnavailable();
    const limit = WORKSPACE_ITEM_PAGE_SIZE;
    const page = await readPage(input, kind, {
      wsId: input.wsId,
      pattern: term ? list.containsPattern(term) : null,
      offset,
      limit,
    });
    const rows = page.rows.map((row) => ({
      ...row,
      title: row.title.trim().slice(0, 120),
    }));
    const next = offset + limit;
    return {
      wsId: input.wsId,
      rows,
      ...(page.more && next <= MAX_OFFSET ? { nextCursor: String(next) } : {}),
    };
  } catch (error) {
    if (error instanceof MeetCallAccessError) throw error;
    throw workspaceItemUnavailable();
  }
}
