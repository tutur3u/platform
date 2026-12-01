import { escapeMailLike, parseMailSearch } from '../search';
import type { ListMailMessagesParams } from '../types';
import { type AnyRecord, privateTable } from './shared';
import { loadThreadPreferences, threadIsVisible } from './thread-preferences';

type SearchResult = {
  hasMore?: boolean;
  rows: AnyRecord[];
  total: number | null;
};

const DATABASE_PAGE_SIZE = 1000;
const THREAD_SCAN_PAGE_SIZE = 200;
const MAX_INLINE_FILTER_IDS = 250;
const COUNT_ONLY_COLUMNS = 'id,status,thread_id';
const MESSAGE_LIST_COLUMNS =
  'body_text,created_at,direction,from_address,from_name,has_attachments,id,mailbox_id,received_at,sent_at,snippet,status,subject,thread_id';
const THREAD_SCAN_COLUMNS =
  'delivery_route,observed_recipient,envelope_to,created_at,direction,from_address,from_name,has_attachments,id,mailbox_id,received_at,sent_at,snippet,status,subject,thread_id';

export async function loadAllRows(
  createQuery: () => AnyRecord,
  errorMessage: string
) {
  const rows: AnyRecord[] = [];
  for (let start = 0; ; start += DATABASE_PAGE_SIZE) {
    const { data, error } = await createQuery().range(
      start,
      start + DATABASE_PAGE_SIZE - 1
    );
    if (error) throw new Error(`${errorMessage}: ${error.message}`);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < DATABASE_PAGE_SIZE) return rows;
  }
}

export async function countAllRows(
  createQuery: () => AnyRecord,
  includeRow: (row: AnyRecord) => boolean,
  errorMessage: string
) {
  let total = 0;
  for (let start = 0; ; start += DATABASE_PAGE_SIZE) {
    const { data, error } = await createQuery().range(
      start,
      start + DATABASE_PAGE_SIZE - 1
    );
    if (error) throw new Error(`${errorMessage}: ${error.message}`);
    const page = data ?? [];
    for (const row of page) {
      if (includeRow(row)) total += 1;
    }
    if (page.length < DATABASE_PAGE_SIZE) return total;
  }
}

export async function loadRowsUntilThreadCount(
  createQuery: () => AnyRecord,
  minimumThreadCount: number,
  includeRow: (row: AnyRecord) => boolean = () => true
) {
  const rows: AnyRecord[] = [];
  const threadIds = new Set<string>();

  for (let start = 0; ; start += THREAD_SCAN_PAGE_SIZE) {
    const { data, error } = await createQuery().range(
      start,
      start + THREAD_SCAN_PAGE_SIZE - 1
    );
    if (error) {
      throw new Error(`Failed to list mail messages: ${error.message}`);
    }

    const page = data ?? [];
    for (const row of page) {
      if (!includeRow(row)) continue;
      rows.push(row);
      if (row.thread_id) threadIds.add(row.thread_id as string);
    }

    if (page.length < THREAD_SCAN_PAGE_SIZE) {
      return { hasMore: false, rows, threadCount: threadIds.size };
    }
    if (threadIds.size >= minimumThreadCount) {
      return { hasMore: true, rows, threadCount: threadIds.size };
    }
  }
}

function intersectIds(current: Set<string> | null, next: Iterable<string>) {
  const nextSet = new Set(next);
  if (current == null) return nextSet;
  return new Set([...current].filter((id) => nextSet.has(id)));
}

async function recipientMessageIds({
  admin,
  kind,
  value,
}: {
  admin: AnyRecord;
  kind: 'bcc' | 'cc' | 'to';
  value: string;
}) {
  const rows = await loadAllRows(
    () =>
      privateTable(admin, 'mail_recipients')
        .select('message_id')
        .eq('kind', kind)
        .ilike('address', `%${escapeMailLike(value)}%`)
        .order('message_id')
        .order('id'),
    'Failed to search mail recipients'
  );
  return rows.map((row) => row.message_id as string);
}

async function labelMessageIds({
  admin,
  mailboxId,
  value,
  systemOnly = false,
}: {
  admin: AnyRecord;
  mailboxId: string;
  value: string;
  /** Match only the system label with this slug, never a user label name. */
  systemOnly?: boolean;
}) {
  const { data: labels, error: labelError } = await privateTable(
    admin,
    'mail_labels'
  )
    .select('id, name, slug, kind')
    .eq('mailbox_id', mailboxId);
  if (labelError)
    throw new Error(`Failed to search mail labels: ${labelError.message}`);

  const normalized = value.trim().toLowerCase();
  const labelIds = (labels ?? [])
    .filter((row: AnyRecord) =>
      systemOnly
        ? row.kind === 'system' && row.slug === normalized
        : row.slug?.toLowerCase() === normalized ||
          row.name?.toLowerCase() === normalized
    )
    .map((row: AnyRecord) => row.id as string);
  if (labelIds.length === 0) return [];

  const rows = await loadAllRows(
    () =>
      privateTable(admin, 'mail_message_labels')
        .select('message_id')
        .in('label_id', labelIds)
        .order('message_id')
        .order('label_id'),
    'Failed to search message labels'
  );
  return rows.map((row) => row.message_id as string);
}

async function folderMessageIds({
  admin,
  folderId,
}: {
  admin: AnyRecord;
  folderId: string;
}) {
  const rows = await loadAllRows(
    () =>
      privateTable(admin, 'mail_message_folders')
        .select('message_id')
        .eq('folder_id', folderId)
        .order('message_id'),
    'Failed to search mail folder'
  );
  return rows.map((row) => row.message_id as string);
}

function idsWithTimestamp(rows: AnyRecord[], column: string) {
  return rows
    .filter((row) => row[column])
    .map((row) => row.message_id as string);
}

export async function queryMailMessageRows({
  admin,
  countOnly = false,
  mailboxId,
  params,
  privateToUser = false,
  threadScan = false,
  userId,
}: {
  admin: AnyRecord;
  countOnly?: boolean;
  privateToUser?: boolean;
  mailboxId: string;
  params: ListMailMessagesParams;
  threadScan?: boolean;
  userId: string;
}): Promise<SearchResult> {
  if (countOnly && threadScan) {
    throw new Error('countOnly cannot be combined with threadScan');
  }
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(Math.max(1, params.pageSize ?? 40), 100);
  const parsed = parseMailSearch(params.query);
  const blockedFolder = params.folder === 'blocked';
  const [threadPreferences, states, blockedIds] = await Promise.all([
    ['inbox', 'snoozed', 'muted'].includes(params.folder ?? 'inbox')
      ? loadThreadPreferences(admin, mailboxId, userId)
      : Promise.resolve(new Map<string, AnyRecord>()),
    loadAllRows(
      () =>
        privateTable(admin, 'mail_message_user_state')
          .select('message_id, read_at, starred_at, archived_at, trashed_at')
          .eq('mailbox_id', mailboxId)
          .eq('user_id', userId)
          .or(mailStateFilter(params))
          .order('message_id'),
      'Failed to search mail state'
    ),
    blockedFolder || params.folder === 'inbox' || !params.folder
      ? labelMessageIds({
          admin,
          mailboxId,
          value: 'blocked',
          systemOnly: true,
        })
      : Promise.resolve([]),
  ]);
  const readIds = idsWithTimestamp(states, 'read_at');
  const starredIds = idsWithTimestamp(states, 'starred_at');
  const archivedIds = idsWithTimestamp(states, 'archived_at');
  const trashedIds = idsWithTimestamp(states, 'trashed_at');
  let includedIds: Set<string> | null = blockedFolder
    ? new Set(blockedIds)
    : null;
  const excludedIds = new Set<string>();

  if (params.folderId) {
    includedIds = intersectIds(
      includedIds,
      await folderMessageIds({ admin, folderId: params.folderId })
    );
  }
  if (params.label) {
    includedIds = intersectIds(
      includedIds,
      await labelMessageIds({ admin, mailboxId, value: params.label })
    );
  }
  for (const recipient of parsed.recipients) {
    includedIds = intersectIds(
      includedIds,
      await recipientMessageIds({ admin, ...recipient })
    );
  }
  for (const label of parsed.labels) {
    includedIds = intersectIds(
      includedIds,
      await labelMessageIds({ admin, mailboxId, value: label })
    );
  }

  const requiredStateSets: string[][] = [];
  if (params.folder === 'starred' || parsed.states.includes('starred')) {
    requiredStateSets.push(starredIds);
  }
  if (params.folder === 'archive' || parsed.states.includes('archived')) {
    requiredStateSets.push(archivedIds);
  }
  if (parsed.states.includes('trash')) requiredStateSets.push(trashedIds);
  if (parsed.states.includes('read')) requiredStateSets.push(readIds);
  for (const ids of requiredStateSets)
    includedIds = intersectIds(includedIds, ids);

  if (params.folder === 'inbox' || !params.folder) {
    for (const id of blockedIds) excludedIds.add(id);
    if (!parsed.states.includes('archived')) {
      for (const id of archivedIds) excludedIds.add(id);
    }
    if (!parsed.states.includes('trash')) {
      for (const id of trashedIds) excludedIds.add(id);
    }
  } else if (params.folder !== 'trash') {
    for (const id of trashedIds) excludedIds.add(id);
  }
  if (parsed.states.includes('unread')) {
    for (const id of readIds) excludedIds.add(id);
  }
  if (includedIds?.size === 0) return { rows: [], total: 0 };

  const needsLocalFiltering =
    threadScan ||
    threadPreferences.size > 0 ||
    ['snoozed', 'muted'].includes(params.folder ?? '') ||
    (includedIds?.size ?? 0) > MAX_INLINE_FILTER_IDS ||
    excludedIds.size > MAX_INLINE_FILTER_IDS;
  const buildQuery = ({
    count = false,
    head = false,
  }: { count?: boolean; head?: boolean } = {}) => {
    const source = privateTable(admin, 'mail_messages');
    const cols = countOnly
      ? COUNT_ONLY_COLUMNS
      : threadScan
        ? THREAD_SCAN_COLUMNS
        : MESSAGE_LIST_COLUMNS;
    let query = (
      count
        ? source.select(
            cols,
            head ? { count: 'exact', head: true } : { count: 'exact' }
          )
        : source.select(cols)
    ).eq('mailbox_id', mailboxId);

    if (privateToUser) query = query.eq('created_by', userId);
    if (params.folder === 'drafts' || parsed.states.includes('draft')) {
      query = query.eq('status', 'draft');
    } else if (params.folder === 'sent' || parsed.states.includes('sent')) {
      query = query.eq('direction', 'outbound').neq('status', 'draft');
    } else if (params.folder === 'spam') {
      query = query.eq('status', 'quarantined');
    } else if (params.folder === 'trash' && !needsLocalFiltering) {
      query = trashedIds.length
        ? query.or(`status.eq.quarantined,id.in.(${trashedIds.join(',')})`)
        : query.eq('status', 'quarantined');
    } else if (params.folder === 'inbox' || !params.folder || blockedFolder) {
      query = query
        .eq('direction', 'inbound')
        .neq('status', 'draft')
        .neq('status', 'quarantined');
    }

    if (!needsLocalFiltering && includedIds)
      query = query.in('id', [...includedIds]);
    if (!needsLocalFiltering && excludedIds.size > 0) {
      query = query.not('id', 'in', `(${[...excludedIds].join(',')})`);
    }
    if (parsed.hasAttachment) query = query.eq('has_attachments', true);
    if (parsed.after)
      query = query.gte('created_at', `${parsed.after}T00:00:00.000Z`);
    if (parsed.before)
      query = query.lt('created_at', `${parsed.before}T00:00:00.000Z`);
    for (const from of parsed.from) {
      query = query.ilike('from_address', `%${escapeMailLike(from)}%`);
    }
    for (const subject of parsed.subject) {
      query = query.ilike('subject', `%${escapeMailLike(subject)}%`);
    }
    if (parsed.freeText.length > 0) {
      query = query.textSearch('search_document', parsed.freeText.join(' '), {
        config: 'simple',
        type: 'websearch',
      });
    }
    if (head) return query;
    return query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
  };

  const start = threadScan ? 0 : (page - 1) * pageSize;
  if (needsLocalFiltering) {
    const trashedIdSet = new Set(trashedIds);
    const includeRow = (row: AnyRecord) => {
      const id = row.id as string;
      if (!threadIsVisible(threadPreferences.get(row.thread_id), params.folder))
        return false;
      if (includedIds && !includedIds.has(id)) return false;
      if (excludedIds.has(id)) return false;
      if (params.folder === 'trash') {
        return row.status === 'quarantined' || trashedIdSet.has(id);
      }
      return true;
    };
    if (countOnly) {
      const total = await countAllRows(
        buildQuery,
        includeRow,
        'Failed to list mail messages'
      );
      return { rows: [], total };
    }
    if (threadScan) {
      const targetThreadCount = page * pageSize + 1;
      const result = await loadRowsUntilThreadCount(
        buildQuery,
        targetThreadCount,
        includeRow
      );
      return {
        hasMore: result.hasMore,
        rows: result.rows,
        total: result.hasMore ? null : result.threadCount,
      };
    }
    const rows = (
      await loadAllRows(buildQuery, 'Failed to list mail messages')
    ).filter(includeRow);
    return {
      rows: rows.slice(start, start + pageSize),
      total: rows.length,
    };
  }

  if (countOnly) {
    const { error, count } = await buildQuery({ count: true, head: true });
    if (error) {
      throw new Error(`Failed to list mail messages: ${error.message}`);
    }
    return { rows: [], total: count ?? 0 };
  }

  const { data, error, count } = await buildQuery({ count: true }).range(
    start,
    start + pageSize - 1
  );
  if (error) throw new Error(`Failed to list mail messages: ${error.message}`);

  return { rows: data ?? [], total: count ?? 0 };
}

export function mailStateFilter(params: ListMailMessagesParams) {
  const { states } = parseMailSearch(params.query);
  const fields = ['archived_at', 'trashed_at'];
  if (states.includes('read') || states.includes('unread'))
    fields.push('read_at');
  if (params.folder === 'starred' || states.includes('starred'))
    fields.push('starred_at');
  return fields.map((field) => `${field}.not.is.null`).join(',');
}
