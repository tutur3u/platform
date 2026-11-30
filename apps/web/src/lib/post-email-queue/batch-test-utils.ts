import { vi } from 'vitest';

export const WS_ID = 'ws-1';
export const GROUP_ID = 'group-1';
export const POST_ID = 'post-1';
export const USER_ID = 'user-1';
export const USER_ID_2 = 'user-2';
export const SENDER_PLATFORM_USER_ID = 'sender-1';
export const QUEUE_ID = 'queue-1';
export const RECIPIENT_EMAIL = 'blocked@tuturuuu.com';

type QueueRow = {
  attempt_count: number;
  batch_id: string | null;
  blocked_reason: string | null;
  cancelled_at: string | null;
  claimed_at: string | null;
  created_at: string;
  group_id: string;
  id: string;
  last_attempt_at: string | null;
  last_error: string | null;
  post_id: string;
  sender_platform_user_id: string;
  sent_at: string | null;
  sent_email_id: string | null;
  status:
    | 'blocked'
    | 'cancelled'
    | 'failed'
    | 'processing'
    | 'queued'
    | 'sent'
    | 'skipped';
  updated_at: string;
  user_id: string;
  ws_id: string;
};

type CheckRow = {
  approval_status: string;
  is_completed: boolean | null;
  notes: string | null;
  post_id: string;
  user: {
    archived?: boolean | null;
    archived_until?: string | null;
    display_name: string | null;
    email: string | null;
    full_name: string | null;
    id: string;
    ws_id?: string;
  } | null;
  user_id: string;
};

type SentEmailRow = {
  created_at: string;
  email?: string;
  id: string;
  post_id: string | null;
  receiver_id: string;
  source_email?: string;
  source_name?: string;
  subject?: string;
  content?: string;
  sender_id?: string;
  ws_id?: string;
};

type EmailAuditRow = {
  created_at: string;
  entity_id: string | null;
  entity_type: string;
  html_content: string | null;
  id: string;
  sent_at: string | null;
  source_email: string;
  source_name: string;
  status: string;
  subject: string;
  to_addresses: string[];
  user_id: string | null;
};

export function createQueueRow(
  overrides: Partial<QueueRow> & {
    id: string;
    user_id: string;
  }
): QueueRow {
  return {
    attempt_count: overrides.attempt_count ?? 0,
    batch_id: overrides.batch_id ?? null,
    blocked_reason: overrides.blocked_reason ?? null,
    cancelled_at: overrides.cancelled_at ?? null,
    claimed_at: overrides.claimed_at ?? null,
    created_at: overrides.created_at ?? '2026-03-28T00:00:00.000Z',
    group_id: overrides.group_id ?? GROUP_ID,
    id: overrides.id,
    last_attempt_at: overrides.last_attempt_at ?? null,
    last_error: overrides.last_error ?? null,
    post_id: overrides.post_id ?? POST_ID,
    sender_platform_user_id:
      overrides.sender_platform_user_id ?? SENDER_PLATFORM_USER_ID,
    sent_at: overrides.sent_at ?? null,
    sent_email_id: overrides.sent_email_id ?? null,
    status: overrides.status ?? 'queued',
    updated_at: overrides.updated_at ?? '2026-03-28T00:00:00.000Z',
    user_id: overrides.user_id,
    ws_id: overrides.ws_id ?? WS_ID,
  };
}

export function createCheckRow(
  overrides: Partial<CheckRow> & {
    user_id: string;
    userEmail: string;
    userWsId?: string;
  }
): CheckRow {
  return {
    approval_status: overrides.approval_status ?? 'APPROVED',
    is_completed: overrides.is_completed ?? true,
    notes: overrides.notes ?? null,
    post_id: overrides.post_id ?? POST_ID,
    user: {
      display_name: overrides.user?.display_name ?? 'Recipient',
      email: overrides.userEmail,
      full_name: overrides.user?.full_name ?? 'Recipient',
      id: overrides.user?.id ?? overrides.user_id,
      ws_id: overrides.userWsId ?? overrides.user?.ws_id ?? WS_ID,
      archived: overrides.user?.archived ?? false,
      archived_until: overrides.user?.archived_until ?? null,
    },
    user_id: overrides.user_id,
  };
}

function matchesFilters(
  row: Record<string, unknown>,
  eqFilters: Map<string, unknown>,
  inFilters: Map<string, unknown[]>
): boolean {
  for (const [field, value] of eqFilters.entries()) {
    if (row[field] !== value) {
      return false;
    }
  }

  for (const [field, values] of inFilters.entries()) {
    if (!values.includes(row[field])) {
      return false;
    }
  }

  return true;
}

export function createSbAdminMock({
  blockedEmails = new Set<string>(),
  checkRows,
  emailAuditRows = [],
  failSentEmailInsert = false,
  failSentStatusUpdate = false,
  postWorkspaces = {},
  memberships,
  membershipError = false,
  onQueueUpdate,
  onSendEmail,
  postCreatedAt,
  queueRows,
  backlogCount,
  shouldFailPostPrefetch = () => false,
  sentEmailRows = [],
  workspaceTimezone = null,
}: {
  blockedEmails?: Set<string>;
  checkRows: CheckRow[];
  emailAuditRows?: EmailAuditRow[];
  failSentEmailInsert?: boolean;
  failSentStatusUpdate?: boolean;
  postWorkspaces?: Record<string, string>;
  memberships?: Array<{ group_id: string; user_id: string; ws_id: string }>;
  membershipError?: boolean;
  onQueueUpdate?: (args: {
    patch: Record<string, unknown>;
    state: {
      queueRows: QueueRow[];
    };
    updatedRows: QueueRow[];
  }) => void;
  onSendEmail?: () => void;
  postCreatedAt?: string;
  queueRows: QueueRow[];
  backlogCount?: number;
  shouldFailPostPrefetch?: () => boolean;
  sentEmailRows?: SentEmailRow[];
  workspaceTimezone?: string | null;
}) {
  const state = {
    membershipReads: [] as Array<{
      groupId: unknown;
      wsId: unknown;
      userIds: string[];
    }>,
    checkEmailUpdates: [] as Array<{
      post_id: string;
      user_id: string;
      email_id: string;
    }>,
    queueRows: [...queueRows],
    queueUpdates: [] as Array<{
      ids: string[];
      patch: Record<string, unknown>;
    }>,
    sentEmailRows: [...sentEmailRows],
  };

  const sentEmailInsertMock = vi.fn((row: Record<string, unknown>) => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => {
        if (failSentEmailInsert) {
          return {
            data: null,
            error: { message: 'sent_emails insert failed' },
          };
        }

        const insertedRow: SentEmailRow = {
          created_at: '2026-03-28T00:05:00.000Z',
          id: `sent-${state.sentEmailRows.length + 1}`,
          post_id: row.post_id as string,
          receiver_id: row.receiver_id as string,
          email: row.email as string,
          content: row.content as string,
          sender_id: row.sender_id as string,
          source_email: row.source_email as string,
          source_name: row.source_name as string,
          subject: row.subject as string,
          ws_id: row.ws_id as string,
        };
        state.sentEmailRows.push(insertedRow);
        onSendEmail?.();
        return {
          data: {
            created_at: insertedRow.created_at,
            id: insertedRow.id,
          },
          error: null,
        };
      }),
    })),
  }));

  const sbAdmin = {
    rpc: vi.fn(async (_name: string, args: { p_emails: string[] }) => ({
      data: args.p_emails.map((email) => ({
        email,
        is_blocked: blockedEmails.has(email),
        reason: null,
      })),
      error: null,
    })),
    schema: () => sbAdmin,
    from: (table: string) => {
      switch (table) {
        case 'workspace_user_groups_users': {
          const filters = new Map<string, unknown>();
          const builder = {
            select() {
              return builder;
            },
            eq(field: string, value: unknown) {
              filters.set(field, value);
              return builder;
            },
            in(_field: string, userIds: string[]) {
              state.membershipReads.push({
                groupId: filters.get('group_id'),
                wsId: filters.get('workspace_users.ws_id'),
                userIds,
              });
              const current =
                memberships ??
                checkRows.map((row) => ({
                  group_id: GROUP_ID,
                  user_id: row.user_id,
                  ws_id: row.user?.ws_id ?? WS_ID,
                }));
              return Promise.resolve({
                data: membershipError
                  ? null
                  : current
                      .filter(
                        (row) =>
                          row.group_id === filters.get('group_id') &&
                          row.ws_id === filters.get('workspace_users.ws_id') &&
                          userIds.includes(row.user_id)
                      )
                      .map(({ user_id }) => ({ user_id })),
                error: membershipError
                  ? { message: 'Fixture membership lookup failed' }
                  : null,
              });
            },
          };
          return builder;
        }
        case 'post_email_queue':
          return {
            select: vi.fn((_columns: string, options?: { head?: boolean }) => {
              const eqFilters = new Map<string, unknown>();
              let attemptLimit = Number.POSITIVE_INFINITY;
              return {
                eq(field: string, value: unknown) {
                  eqFilters.set(field, value);
                  return this;
                },
                is(field: string, value: unknown) {
                  eqFilters.set(field, value);
                  return this;
                },
                lt(field: string, value: number) {
                  if (field === 'attempt_count') attemptLimit = value;
                  return this;
                },
                in(field: string, values: string[]) {
                  if (options?.head)
                    return Promise.resolve({
                      count: backlogCount ?? 0,
                      error: null,
                    });
                  return Promise.resolve({
                    data: state.queueRows.filter((row) =>
                      matchesFilters(row, eqFilters, new Map([[field, values]]))
                    ),
                    error: null,
                  });
                },
                order() {
                  return this;
                },
                limit: vi.fn(async (limit: number) => ({
                  data: state.queueRows
                    .filter(
                      (row) =>
                        row.attempt_count < attemptLimit &&
                        matchesFilters(row, eqFilters, new Map())
                    )
                    .slice(0, limit),
                  error: null,
                })),
                maybeSingle: vi.fn(async () => ({
                  data:
                    state.queueRows.find((row) =>
                      matchesFilters(row, eqFilters, new Map())
                    ) ?? null,
                  error: null,
                })),
              };
            }),
            update: vi.fn((patch: Record<string, unknown>) => {
              const eqFilters = new Map<string, unknown>();
              const inFilters = new Map<string, unknown[]>();
              let executed = false;
              let excludeHeld = false;

              const applyUpdate = () => {
                if (executed) {
                  return state.queueRows.filter((row) =>
                    matchesFilters(row, eqFilters, inFilters)
                  );
                }

                executed = true;
                const updatedRows = state.queueRows.filter(
                  (row) =>
                    matchesFilters(row, eqFilters, inFilters) &&
                    (!excludeHeld ||
                      row.last_error !== 'post_email_reconciliation_required')
                );
                for (const row of updatedRows) {
                  Object.assign(row, patch);
                }
                state.queueUpdates.push({
                  ids: updatedRows.map((row) => row.id),
                  patch,
                });
                onQueueUpdate?.({
                  patch,
                  state: {
                    queueRows: state.queueRows,
                  },
                  updatedRows,
                });
                return updatedRows;
              };

              const builder = {
                eq(field: string, value: unknown) {
                  eqFilters.set(field, value);
                  return builder;
                },
                is(field: string, value: unknown) {
                  eqFilters.set(field, value);
                  return builder;
                },
                in(field: string, value: unknown[]) {
                  inFilters.set(field, value);
                  return builder;
                },
                or(filter: string) {
                  excludeHeld = filter.includes(
                    'last_error.neq.post_email_reconciliation_required'
                  );
                  return builder;
                },
                lt() {
                  return builder;
                },
                select: vi.fn(async (columns: string) =>
                  failSentStatusUpdate && patch.status === 'sent'
                    ? { data: null, error: { message: 'Status write failed' } }
                    : {
                        data: applyUpdate().map((row) =>
                          columns === '*' ? row : { id: row.id }
                        ),
                        error: null,
                      }
                ),
              };

              Object.defineProperty(builder, 'then', {
                value(onfulfilled: unknown, onrejected: unknown) {
                  applyUpdate();
                  return Promise.resolve({ error: null }).then(
                    onfulfilled as
                      | ((value: { error: null }) => unknown)
                      | undefined,
                    onrejected as ((reason: unknown) => unknown) | undefined
                  );
                },
              });

              return builder;
            }),
            upsert: vi.fn(
              (
                row: Record<string, unknown>,
                options: { ignoreDuplicates?: boolean }
              ) => ({
                select: vi.fn(async () => {
                  const existingRow = state.queueRows.find(
                    (queueRow) =>
                      queueRow.post_id === row.post_id &&
                      queueRow.user_id === row.user_id
                  );

                  if (existingRow) {
                    if (options.ignoreDuplicates)
                      return { data: [], error: null };
                    Object.assign(existingRow, row);
                    return { data: [existingRow], error: null };
                  }

                  const insertedRow = createQueueRow({
                    id: QUEUE_ID,
                    user_id: row.user_id as string,
                    attempt_count: row.attempt_count as number,
                    batch_id: row.batch_id as string | null,
                    blocked_reason: row.blocked_reason as string | null,
                    cancelled_at: row.cancelled_at as string | null,
                    claimed_at: row.claimed_at as string | null,
                    group_id: row.group_id as string,
                    last_attempt_at: row.last_attempt_at as string | null,
                    last_error: row.last_error as string | null,
                    post_id: row.post_id as string,
                    sender_platform_user_id:
                      row.sender_platform_user_id as string,
                    sent_at: row.sent_at as string | null,
                    sent_email_id: row.sent_email_id as string | null,
                    status: row.status as QueueRow['status'],
                    ws_id: row.ws_id as string,
                  });
                  state.queueRows.push(insertedRow);
                  return { data: [insertedRow], error: null };
                }),
              })
            ),
          };
        case 'user_group_posts':
          return {
            select: vi.fn(() => ({
              in: vi.fn(async (_field: string, values: string[]) => ({
                ...(shouldFailPostPrefetch()
                  ? {
                      data: null,
                      error: new Error('Post prefetch unavailable'),
                    }
                  : {
                      data: values.map((postId) => ({
                        content: 'Post content',
                        created_at: postCreatedAt ?? new Date().toISOString(),
                        group_id: GROUP_ID,
                        id: postId,
                        title: 'Post title',
                        workspace_user_groups: {
                          name: 'Group 1',
                          ws_id: postWorkspaces[postId] ?? WS_ID,
                        },
                      })),
                      error: null,
                    }),
              })),
            })),
          };
        case 'workspaces':
          return {
            select: vi.fn(() => ({
              eq: vi.fn((_field: string, value: string) => ({
                maybeSingle: vi.fn(async () => ({
                  data:
                    value === WS_ID
                      ? {
                          timezone: workspaceTimezone,
                        }
                      : null,
                  error: null,
                })),
              })),
            })),
          };
        case 'user_group_post_checks':
          return {
            select: vi.fn(() => ({
              in(field: string, values: string[]) {
                const postIds =
                  field === 'post_id'
                    ? values
                    : checkRows.map((row) => row.post_id);
                const userIds =
                  field === 'user_id'
                    ? values
                    : checkRows.map((row) => row.user_id);

                return {
                  in: vi.fn(
                    async (nestedField: string, nestedValues: string[]) => ({
                      data: checkRows.filter((row) => {
                        const resolvedPostIds =
                          nestedField === 'post_id' ? nestedValues : postIds;
                        const resolvedUserIds =
                          nestedField === 'user_id' ? nestedValues : userIds;

                        return (
                          resolvedPostIds.includes(row.post_id) &&
                          resolvedUserIds.includes(row.user_id)
                        );
                      }),
                      error: null,
                    })
                  ),
                };
              },
            })),
            update: vi.fn((patch: Record<string, unknown>) => ({
              eq(field: string, value: unknown) {
                const eqFilters = new Map<string, unknown>([[field, value]]);
                return {
                  eq: vi.fn(async (nextField: string, nextValue: unknown) => {
                    eqFilters.set(nextField, nextValue);
                    const matchedRows = checkRows.filter((row) =>
                      matchesFilters(row, eqFilters, new Map())
                    );

                    for (const row of matchedRows) {
                      if (typeof patch.email_id === 'string') {
                        state.checkEmailUpdates.push({
                          email_id: patch.email_id,
                          post_id: row.post_id,
                          user_id: row.user_id,
                        });
                      }
                    }

                    return { error: null };
                  }),
                };
              },
            })),
          };
        case 'sent_emails':
          return {
            select: vi.fn(() => {
              const eqFilters = new Map<string, unknown>();
              const inFilters = new Map<string, unknown[]>();

              const builder = {
                eq(field: string, value: unknown) {
                  eqFilters.set(field, value);
                  return builder;
                },
                in(field: string, value: unknown[]) {
                  inFilters.set(field, value);
                  return builder;
                },
                order() {
                  return builder;
                },
                limit: vi.fn(async (limit: number) => ({
                  data: state.sentEmailRows
                    .filter((row) => matchesFilters(row, eqFilters, inFilters))
                    .slice(0, limit)
                    .map((row) => ({
                      created_at: row.created_at,
                      id: row.id,
                    })),
                  error: null,
                })),
              };

              Object.defineProperty(builder, 'then', {
                value(onfulfilled: unknown, onrejected: unknown) {
                  return Promise.resolve({
                    data: state.sentEmailRows
                      .filter((row) =>
                        matchesFilters(row, eqFilters, inFilters)
                      )
                      .map((row) => ({
                        created_at: row.created_at,
                        id: row.id,
                        post_id: row.post_id,
                        receiver_id: row.receiver_id,
                      })),
                    error: null,
                  }).then(
                    onfulfilled as
                      | ((value: { data: unknown[]; error: null }) => unknown)
                      | undefined,
                    onrejected as ((reason: unknown) => unknown) | undefined
                  );
                },
              });

              return builder;
            }),
            insert: sentEmailInsertMock,
          };
        case 'email_audit':
          return {
            select: vi.fn(() => {
              const eqFilters = new Map<string, unknown>();
              const inFilters = new Map<string, unknown[]>();
              const builder = {
                eq(field: string, value: unknown) {
                  eqFilters.set(field, value);
                  return builder;
                },
                in(field: string, value: unknown[]) {
                  inFilters.set(field, value);
                  return Promise.resolve({
                    data: emailAuditRows.filter((row) =>
                      matchesFilters(row, eqFilters, new Map([[field, value]]))
                    ),
                    error: null,
                  });
                },
              };
              return builder;
            }),
          };
        case 'workspace_email_credentials':
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: {
                    source_email: 'notifications@tuturuuu.com',
                    source_name: 'Tuturuuu',
                  },
                  error: null,
                })),
              })),
            })),
          };
        default:
          throw new Error(`Unexpected table ${table}`);
      }
    },
  };

  return {
    sbAdmin,
    sentEmailInsertMock,
    state,
  };
}
