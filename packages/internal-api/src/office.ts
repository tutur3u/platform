import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  type InternalApiFetchInit,
} from './client';
import { parseInternalApiError } from './internal-api-error';

export type OfficeKind = 'folder' | 'doc' | 'slides' | 'sheet';
export type OfficeContentSchema = Exclude<OfficeKind, 'folder'>;
export type OfficeVisibility =
  | 'workspace'
  | 'restricted'
  | 'authenticated'
  | 'public';
export type OfficeRole = 'viewer' | 'editor' | 'admin';
export type OfficeContent =
  | null
  | boolean
  | number
  | string
  | OfficeContent[]
  | { [key: string]: OfficeContent };

export type OfficeAccess = {
  canRead: boolean;
  canEdit: boolean;
  canManage: boolean;
};

export type OfficeItemSummary = {
  id: string;
  ws_id: string;
  kind: OfficeKind;
  parent_id: string | null;
  title: string;
  content_schema: OfficeContentSchema | null;
  content_schema_version: number;
  revision: number;
  visibility: OfficeVisibility;
  has_share_link: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type OfficeItem = OfficeItemSummary & { content: OfficeContent };
export type OfficeItemDetail = Omit<OfficeItem, 'created_by' | 'updated_by'> &
  Partial<Pick<OfficeItem, 'created_by' | 'updated_by'>>;
export type OfficeItemRevision = {
  is_checkpoint: boolean;
  item_id: string;
  revision: number;
  title: string;
  content: OfficeContent;
  content_schema_version: number;
  message: string | null;
  created_by: string | null;
  created_at: string;
};

export type OfficeItemCreate = {
  kind: OfficeKind;
  title: string;
  parent_id?: string | null | undefined;
  content?: OfficeContent | undefined;
  content_schema_version?: number | undefined;
  visibility?: OfficeVisibility | undefined;
};

export type OfficeItemUpdate = {
  title?: string | undefined;
  parent_id?: string | null | undefined;
  visibility?: OfficeVisibility | undefined;
  share_link?: boolean | undefined;
};

export type OfficeSave = {
  content: OfficeContent;
  content_schema_version: number;
  base_revision: number;
  message?: string | undefined;
  checkpoint?: boolean | undefined;
};

export type OfficeSaveResult =
  | { revision: number }
  | { current_revision: number };
export type OfficeMember = { user_id: string; role: OfficeRole };

/** Editable kinds served by the Slides and Sheets apps. */
export type OfficeEditorKindName = 'slides' | 'sheet';

/** Workspace admission for an Office editor app. */
export type OfficeWorkspaceContext = {
  ws_id: string;
  kind: OfficeEditorKindName;
  can_create: boolean;
};

export interface OfficeAssistUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
}

export interface SlidesDeckSuggestionResult {
  readonly kind: 'slides_deck';
  readonly applied: false;
  readonly requiresExplicitApply: true;
  readonly candidates: readonly {
    readonly id: string;
    readonly title: string;
    readonly markdown: string;
    readonly content: OfficeContent;
    readonly slideCount: number;
    readonly slides: readonly {
      readonly markdown: string;
      readonly speakerNotes: string;
    }[];
  }[];
  readonly usage: OfficeAssistUsage;
}

export interface SheetsFormulaSuggestionResult {
  readonly kind: 'sheets_formula';
  readonly applied: false;
  readonly requiresExplicitApply: true;
  readonly targetCell: string | null;
  readonly candidates: readonly {
    readonly id: string;
    readonly source: string;
    readonly explanation: string;
    readonly functions: readonly string[];
    readonly referenceCost: number;
  }[];
  readonly usage: OfficeAssistUsage;
}

function mutation(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  payload?: unknown
) {
  return {
    method,
    ...(payload !== undefined && {
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
    }),
  };
}

export function workspaceOffice(
  wsId: string,
  options?: InternalApiClientOptions,
  shareToken?: string
) {
  const client = getInternalApiClient(options);
  const root = `/api/v1/workspaces/${encodePathSegment(wsId)}/office/items`;
  const item = (id: string) => `${root}/${encodePathSegment(id)}`;
  const request = (init: InternalApiFetchInit): InternalApiFetchInit => {
    if (!shareToken) return { ...init, cache: 'no-store' };
    const headers = new Headers(init.headers);
    headers.set('X-Office-Share-Token', shareToken);
    return { ...init, cache: 'no-store', redirect: 'error', headers };
  };
  const json = <T>(path: string, init: InternalApiFetchInit = {}) =>
    client.json<T>(path, request(init));

  async function save(
    path: string,
    init: InternalApiFetchInit
  ): Promise<OfficeSaveResult> {
    const response = await client.fetch(path, request(init));
    if (response.ok) return response.json();
    if (response.status === 409) {
      const conflict: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      if (
        conflict &&
        typeof conflict === 'object' &&
        'current_revision' in conflict &&
        typeof conflict.current_revision === 'number'
      ) {
        return { current_revision: conflict.current_revision };
      }
    }
    throw await parseInternalApiError(response);
  }

  return {
    getContext: (kind: OfficeEditorKindName) =>
      json<OfficeWorkspaceContext>(
        `/api/v1/workspaces/${encodePathSegment(wsId)}/office/context`,
        { query: { kind } }
      ),
    suggest: <Result>(
      id: string,
      input:
        | { kind: 'slides_deck'; input: { outline: string } }
        | { kind: 'sheets_formula'; input: { prompt: string } },
      signal?: AbortSignal
    ) =>
      json<Result>(
        `/api/v1/workspaces/${encodePathSegment(wsId)}/office/assist/${encodePathSegment(id)}`,
        { ...mutation('POST', input), signal }
      ),
    listItems: (query?: {
      kind?: OfficeKind;
      parent?: string | null;
      q?: string;
      cursor?: string;
    }) =>
      json<{ items: OfficeItemSummary[]; next_cursor: string | null }>(root, {
        query: {
          ...query,
          parent: query?.parent === null ? 'root' : query?.parent,
        },
      }),
    createItem: (input: OfficeItemCreate) =>
      json<{ item: OfficeItem }>(root, mutation('POST', input)),
    getItem: (id: string) =>
      json<{ item: OfficeItemDetail; access: OfficeAccess }>(item(id)),
    updateItem: (id: string, input: OfficeItemUpdate) =>
      json<{ item: OfficeItem; share_token?: string | null }>(
        item(id),
        mutation('PATCH', input)
      ),
    archiveItem: (id: string) => json<void>(item(id), mutation('DELETE')),
    saveContent: (id: string, input: OfficeSave) =>
      save(`${item(id)}/content`, mutation('PUT', input)),
    listRevisions: (id: string, cursor?: string) =>
      json<{
        revisions: Omit<OfficeItemRevision, 'content'>[];
        next_cursor: string | null;
      }>(`${item(id)}/revisions`, { query: { cursor } }),
    getRevision: (id: string, revision: number) =>
      json<{ revision: OfficeItemRevision }>(
        `${item(id)}/revisions/${revision}`
      ),
    restoreRevision: (
      id: string,
      input: { revision: number; base_revision: number }
    ) => save(`${item(id)}/restore`, mutation('POST', input)),
    listMembers: (id: string) =>
      json<{ members: OfficeMember[] }>(`${item(id)}/members`),
    putMember: (id: string, input: OfficeMember) =>
      json<{ member: OfficeMember }>(
        `${item(id)}/members`,
        mutation('PUT', input)
      ),
    deleteMember: (id: string, userId: string) =>
      json<void>(
        `${item(id)}/members`,
        mutation('DELETE', { user_id: userId })
      ),
  };
}
