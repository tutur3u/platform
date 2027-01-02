import { CONTACTS_EDUCATION_EXTRAS } from '@tuturuuu/users-core/lib/education-extras';
import {
  MESSAGE_LIMITS,
  messageText,
  parseMessageContent,
} from '@tuturuuu/users-core/lib/message-content';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { z } from 'zod';
import {
  defaultRpc,
  fail,
  type RpcError,
  reply,
  STAFF_PARENT_PORTAL_PARTNER,
  type StaffRpc,
} from './staff-parent-portal';

const id = z.uuid().transform((value) => value.toLowerCase());
const count = z.number().int().min(0);
// Read back from the database. Seeded local accounts have IDs without a UUID
// version, which `z.uuid` refuses; the same IDs come back as chosen parents.
const storedId = z.guid();
const chosenId = storedId.transform((value) => value.toLowerCase());
const audience = {
  everyone: z.boolean(),
  classIds: z.array(id).max(500),
  parentIds: z.array(chosenId).max(5000),
};
const title = z.string().trim().max(MESSAGE_LIMITS.title);
const text = z.string().trim().max(MESSAGE_LIMITS.text);
/** Formatted text, images and videos; absent for a message of plain text. */
const content = z
  .unknown()
  .transform((value, context) => {
    const parsed = parseMessageContent(value);
    if (parsed) return parsed;
    context.addIssue({ code: 'custom', message: 'Unsupported content' });
    return z.NEVER;
  })
  .optional();
const announceBody = z.strictObject({
  /** The draft's ID, so a repeated request sends once. */
  requestId: id,
  /** The revision staff see; 0 for a message never saved. */
  revision: count,
  title: title.min(1),
  body: text.min(1),
  content,
  ...audience,
});
const draftBody = z.strictObject({
  /** The revision staff edited; 0 for a new draft. */
  revision: count,
  title,
  body: text,
  content,
  ...audience,
});
const legacyBody = z.strictObject({
  /** One per message the screen composes, so a repeated request sends once. */
  requestId: id,
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(2000),
});
const legacyList = z.strictObject({
  recipients: count,
  announcements: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      body: z.string(),
      sentAt: z.iso.datetime({ offset: true }),
      withdrawn: z.boolean(),
      recipients: count,
      read: count,
    })
  ),
});
const moreBody = z.strictObject({ ...audience, requestId: id });

const time = z.iso.datetime({ offset: true });
const listed = z.strictObject({
  drafts: z.array(
    z.strictObject({
      id: storedId,
      title: z.string(),
      body: z.string(),
      everyone: z.boolean(),
      classIds: z.array(storedId),
      classNames: z.array(z.string()),
      parentIds: z.array(storedId),
      revision: count,
      savedAt: time,
      savedBy: z.string().nullable(),
      content,
    })
  ),
  announcements: z.array(
    z.strictObject({
      id: storedId,
      title: z.string(),
      body: z.string(),
      sentAt: time,
      withdrawn: z.boolean(),
      everyone: z.boolean(),
      classNames: z.array(z.string()),
      chosen: z.boolean(),
      recipients: count,
      read: count,
      content,
    })
  ),
});
const people = z.strictObject({
  classes: z.array(z.strictObject({ id: storedId, name: z.string() })),
  people: z.array(
    z.strictObject({
      parentId: storedId,
      parentName: z.string().nullable(),
      childName: z.string().nullable(),
      classIds: z.array(storedId),
      ready: z.boolean(),
    })
  ),
  received: z.array(z.strictObject({ parentId: storedId, read: z.boolean() })),
});
const saved = z.strictObject({ id: storedId, revision: count, savedAt: time });
const sent = z.strictObject({ id: storedId, recipients: count });

const itemKinds = [
  'view_user_groups_reports',
  'view_user_groups_scores',
  'view_invoices',
] as const;

export type StaffAnnouncementAction =
  | { type: 'list' }
  | { type: 'announce' }
  /** Whom a message can go to, and who has the given one. */
  | { type: 'people' }
  | { type: 'save_draft' | 'delete_draft'; draftId: string }
  | { type: 'send_more'; announcementId: string }
  | { type: 'withdraw'; announcementId: string };

/** The workspace, for staff who may write to its families, or the refusal. */
export async function messageAccess(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string
) {
  if (!CONTACTS_EDUCATION_EXTRAS) return reply({ error: 'not_found' }, 404);
  const permissions = await getPermissions({
    wsId: rawWsId,
    user: { id: user.id, email: user.email ?? null },
    request,
  });
  if (!permissions) return reply({ error: 'not_found' }, 404);
  if (
    !permissions.containsPermission('manage_users') ||
    !permissions.containsPermission('view_users_private_info') ||
    !itemKinds.some((kind) => permissions.containsPermission(kind))
  ) {
    return reply({ error: 'forbidden' }, 403);
  }
  return { wsId: permissions.wsId };
}

/**
 * Messages to the verified families of the workspace: drafts, and sending to
 * everyone, to classes or to single parents. Needs the same access as the
 * parent portal page: manage_users, view_users_private_info and at least one
 * kind of shared item.
 */
export async function handleStaffAnnouncements(
  request: Request,
  user: { id: string; email?: string | null },
  rawWsId: string,
  action: StaffAnnouncementAction,
  rpcFactory: () => Promise<StaffRpc> = defaultRpc
) {
  const access = await messageAccess(request, user, rawWsId);
  if (access instanceof Response) return access;
  // Only the list of people takes a query: the message to compare with.
  const query = new URL(request.url).searchParams;
  const v2 =
    query.get('version') === '2' &&
    query.getAll('version').length === 1 &&
    (action.type === 'list' || action.type === 'announce');
  if (v2) query.delete('version');
  const messageId = id
    .optional()
    .safeParse(query.get('announcementId') ?? undefined);
  if (
    query.size > (action.type === 'people' ? 1 : 0) ||
    (query.size === 1 && !query.has('announcementId')) ||
    !messageId.success
  ) {
    return reply({ error: 'invalid_request' }, 400);
  }
  const base = {
    p_partner: STAFF_PARENT_PORTAL_PARTNER,
    p_ws_id: access.wsId,
  };
  const answer = async <T extends z.ZodType>(
    fn: string,
    args: Record<string, unknown>,
    schema: T,
    status = 200
  ) => {
    const rpc = await rpcFactory();
    const { data, error } = await rpc(fn, { ...base, ...args });
    if (error?.code === '54000' && fn === 'staff_parent_portal_announce') {
      return reply({ error: 'daily_limit', code: 'daily_limit' }, 429);
    }
    if (error) return refuse(error);
    const parsed = schema.safeParse(data);
    return parsed.success ? reply(parsed.data, status) : fail(null);
  };

  if (action.type === 'list') {
    return v2
      ? answer('staff_parent_portal_announcements_v2', {}, listed)
      : answer('staff_parent_portal_announcements', {}, legacyList);
  }
  if (action.type === 'people') {
    return answer(
      'staff_parent_portal_message_people',
      messageId.data ? { p_announcement_id: messageId.data } : {},
      people.transform((result) => ({ ...result, actorId: user.id }))
    );
  }

  if (action.type === 'withdraw') {
    const announcementId = id.safeParse(action.announcementId);
    if (!announcementId.success) return reply({ error: 'not_found' }, 404);
    const rpc = await rpcFactory();
    const { error } = await rpc('staff_parent_portal_withdraw_announcement', {
      ...base,
      p_actor: user.id,
      p_announcement_id: announcementId.data,
    });
    return error ? fail(error) : reply({ withdrawn: true });
  }

  if (action.type === 'delete_draft') {
    const draftId = id.safeParse(action.draftId);
    if (!draftId.success) return reply({ error: 'not_found' }, 404);
    const body = z
      .strictObject({ revision: count.positive() })
      .safeParse(await request.json().catch(() => undefined));
    if (!body.success) return reply({ error: 'invalid_request' }, 400);
    const rpc = await rpcFactory();
    const { error } = await rpc('staff_parent_portal_delete_draft', {
      p_revision: body.data.revision,
      ...base,
      p_id: draftId.data,
    });
    return error ? refuse(error) : reply({ deleted: true });
  }

  const input = await request.json().catch(() => undefined);
  if (action.type === 'save_draft') {
    const draftId = id.safeParse(action.draftId);
    if (!draftId.success) return reply({ error: 'not_found' }, 404);
    const body = draftBody.safeParse(input);
    if (!body.success) return reply({ error: 'invalid_request' }, 400);
    const words = wordsOf(body.data);
    if (!words) return reply({ error: 'invalid_request' }, 400);
    return answer(
      words.p_content
        ? 'staff_parent_portal_save_draft_v2'
        : 'staff_parent_portal_save_draft',
      {
        p_actor: user.id,
        p_id: draftId.data,
        p_revision: body.data.revision,
        p_title: body.data.title,
        ...words,
        ...audienceArgs(body.data),
      },
      saved
    );
  }
  if (action.type === 'send_more') {
    const announcementId = id.safeParse(action.announcementId);
    if (!announcementId.success) return reply({ error: 'not_found' }, 404);
    const body = moreBody.safeParse(input);
    if (!body.success) return reply({ error: 'invalid_request' }, 400);
    return answer(
      'staff_parent_portal_send_more',
      {
        p_actor: user.id,
        p_announcement_id: announcementId.data,
        p_request_id: body.data.requestId,
        ...audienceArgs(body.data),
      },
      sent
    );
  }

  if (!v2) {
    const legacy = legacyBody.safeParse(input);
    if (!legacy.success) return reply({ error: 'invalid_request' }, 400);
    return answer(
      'staff_parent_portal_announce',
      {
        p_actor: user.id,
        p_request_id: legacy.data.requestId,
        p_title: legacy.data.title,
        p_body: legacy.data.body,
      },
      sent,
      201
    );
  }
  const body = announceBody.safeParse(input);
  if (!body.success) return reply({ error: 'invalid_request' }, 400);
  const words = wordsOf(body.data);
  if (!words?.p_body) return reply({ error: 'invalid_request' }, 400);
  return answer(
    words.p_content
      ? 'staff_parent_portal_announce_v3'
      : 'staff_parent_portal_announce_v2',
    {
      p_actor: user.id,
      p_request_id: body.data.requestId,
      p_revision: body.data.revision,
      p_title: body.data.title,
      ...words,
      ...audienceArgs(body.data),
    },
    sent,
    201
  );
}

/**
 * The plain text is read from the formatted text, so the two never differ.
 * Null when it is too long.
 */
function wordsOf(message: {
  body: string;
  content?: z.infer<typeof content>;
}): { p_body: string; p_content?: unknown } | null {
  if (!message.content) return { p_body: message.body };
  const body = messageText(message.content);
  return body.length > MESSAGE_LIMITS.text
    ? null
    : { p_body: body, p_content: message.content };
}

const audienceArgs = (chosen: {
  everyone: boolean;
  classIds: string[];
  parentIds: string[];
}) => ({
  p_everyone: chosen.everyone,
  p_group_ids: chosen.classIds,
  p_parent_ids: chosen.parentIds,
});

/** Refusals that mean something else for a message than for a shared item. */
function refuse(error: NonNullable<RpcError>) {
  switch (error.code) {
    case '40001':
    case 'PT409':
      return reply({ error: 'message_changed', code: 'message_changed' }, 409);
    case '54000':
      return reply({ error: 'draft_limit', code: 'draft_limit' }, 409);
    case '55000':
      return reply({ error: 'no_recipients', code: 'no_recipients' }, 409);
    default:
      return fail(error);
  }
}
