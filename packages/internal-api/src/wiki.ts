import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  type InternalApiFetchInit,
} from './client';
import { parseInternalApiError } from './internal-api-error';

export type WikiVisibility =
  | 'workspace'
  | 'restricted'
  | 'authenticated'
  | 'public';

export interface WikiSpaceSummary {
  id: string;
  ws_id: string;
  slug: string;
  title: string;
  description: string;
  icon: string | null;
  visibility: WikiVisibility;
  has_share_link: boolean;
  page_count?: number;
  updated_at: string;
  access: { canRead: boolean; canEdit: boolean; canManage: boolean };
}

export interface WikiPageSummary {
  id: string;
  path: string;
  title: string;
  icon: string | null;
  position: number;
  revision: number;
  excerpt: string;
  updated_at: string;
}

export interface WikiPageDetail extends WikiPageSummary {
  space_slug: string;
  body: string;
  created_at: string;
  updated_by: { id: string; name: string | null } | null;
  backlinks: { space_slug: string; path: string; title: string }[];
  starred: boolean;
  redirected_from?: string;
}

type WikiWriteProtection = { overwrite: boolean; unarchive: boolean };

export interface WikiPagePut {
  path: string;
  title: string;
  body: string;
  position?: number | undefined;
  icon?: string | null | undefined;
  message?: string | undefined;
  agent_label?: string | undefined;
  base_revision?: number | undefined;
  base_page_id?: string | undefined;
  create_parents?: boolean | undefined;
  protection?: WikiWriteProtection | undefined;
}

export interface WikiPutResult {
  path: string;
  status: 'created' | 'updated' | 'unchanged' | 'conflict' | 'parent_missing';
  reason?:
    | 'archived'
    | 'base_revision_required'
    | 'revision_mismatch'
    | 'page_mismatch'
    | 'path_exists';
  page_id: string | null;
  revision: number | null;
}

export interface WikiImport {
  dry_run?: boolean | undefined;
  protection?: WikiWriteProtection | undefined;
  pages: Omit<WikiPagePut, 'protection'>[];
}

export interface WikiSpaceCreate {
  slug: string;
  title: string;
  description?: string | undefined;
  icon?: string | null | undefined;
  visibility?: WikiVisibility | undefined;
}

export type WikiSpaceUpdate = Partial<Omit<WikiSpaceCreate, 'slug'>> & {
  share_link?: boolean | undefined;
  share_link_if_missing?: true | undefined;
};

export type WikiActivityPage = WikiPageSummary & { space_slug: string };
export type WikiStarredPage = WikiActivityPage & { starred_at: string };

export interface WikiSearchHit {
  space_slug: string;
  path: string;
  title: string;
  snippet: string;
  updated_at: string;
}

export interface WikiImportResponse {
  dry_run: boolean;
  pages: WikiPutResult[];
}

export interface WikiExportResponse {
  files: { name: string; content: string }[];
  next_cursor: string | null;
}

type WikiRevisionSummary = {
  revision: number;
  path: string;
  title: string;
  message: string | null;
  agent_label: string | null;
  created_by: string | null;
  created_at: string;
};

export type WikiComment = {
  id: string;
  author: { name: string | null; is_self: boolean };
  body_md: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export interface WikiAsset {
  sha256: string;
  /** Stable app URL; every request re-checks space read access. */
  url: string;
  content_type: string;
  size: number;
}

type WikiMember = { user_id: string; role: 'viewer' | 'editor' | 'admin' };
function mutation(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) {
  return {
    method,
    ...(body !== undefined && {
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  };
}

/** Builds a workspace-scoped Wiki client using either the app session or caller-supplied auth. */
export function workspaceWiki(
  workspaceId: string,
  options?: InternalApiClientOptions,
  shareToken?: string
) {
  const client = getInternalApiClient(options);
  const root = `/api/v1/workspaces/${encodePathSegment(workspaceId)}/wiki`;
  const spacePath = (space: string) => `/spaces/${encodePathSegment(space)}`;
  const request = (init: InternalApiFetchInit): InternalApiFetchInit => {
    if (!shareToken) return { ...init, cache: 'no-store' };
    const headers = new Headers(init.headers);
    headers.set('X-Wiki-Share-Token', shareToken);
    return { ...init, cache: 'no-store', headers, redirect: 'error' };
  };
  const json = <T>(path: string, init: InternalApiFetchInit = {}) =>
    client.json<T>(`${root}${path}`, request(init));

  async function putResult(path: string, init: InternalApiFetchInit) {
    const response = await client.fetch(`${root}${path}`, request(init));
    if (response.ok || response.status === 409 || response.status === 422) {
      const result: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      if (
        result &&
        typeof result === 'object' &&
        'path' in result &&
        typeof result.path === 'string' &&
        'status' in result &&
        [
          'created',
          'updated',
          'unchanged',
          'conflict',
          'parent_missing',
        ].includes(String(result.status))
      )
        return result as WikiPutResult;
    }
    throw await parseInternalApiError(response);
  }

  return {
    getWorkspaceContext: () =>
      json<{ ws_id: string; can_create: boolean }>('/context'),
    listSpaces: () => json<{ spaces: WikiSpaceSummary[] }>('/spaces'),
    getSpace: (space: string) =>
      json<{ space: WikiSpaceSummary; pages: WikiPageSummary[] }>(
        spacePath(space)
      ),
    createSpace: (payload: WikiSpaceCreate) =>
      json<{ space: WikiSpaceSummary }>('/spaces', mutation('POST', payload)),
    getShareLink: (space: string) =>
      json<{ has_share_link: boolean; share_token: string | null }>(
        `${spacePath(space)}/share-link`
      ),
    updateSpace: (space: string, payload: WikiSpaceUpdate) =>
      json<{ space: WikiSpaceSummary; share_token: string | null }>(
        spacePath(space),
        mutation('PATCH', payload)
      ),
    archiveSpace: (space: string) =>
      json<void>(spacePath(space), mutation('DELETE')),
    listMembers: (space: string) =>
      json<{ members: (WikiMember & { name: string | null })[] }>(
        `${spacePath(space)}/members`
      ),
    putMember: (space: string, member: WikiMember) =>
      json<{ member: WikiMember }>(
        `${spacePath(space)}/members`,
        mutation('PUT', member)
      ),
    deleteMember: (space: string, userId: string) =>
      json<void>(`${spacePath(space)}/members`, {
        method: 'DELETE',
        query: { user_id: userId },
      }),
    listPages: (space: string) =>
      json<{ pages: WikiPageSummary[] }>(`${spacePath(space)}/pages`),
    putPage: (space: string, payload: WikiPagePut) =>
      putResult(`${spacePath(space)}/pages`, mutation('PUT', payload)),
    getPage: (space: string, path: string) =>
      json<WikiPageDetail>(`${spacePath(space)}/page`, { query: { path } }),
    async getMarkdown(space: string, path: string) {
      const response = await client.fetch(
        `${root}${spacePath(space)}/page`,
        request({ query: { path, format: 'md' } })
      );
      if (!response.ok) throw await parseInternalApiError(response);
      return response.text();
    },
    movePage: (
      space: string,
      path: string,
      payload: {
        to_path: string;
        base_revision: number;
        expected_page_id?: string;
      }
    ) =>
      json<{ status: 'moved'; path: string }>(`${spacePath(space)}/page/move`, {
        ...mutation('POST', payload),
        query: { path },
      }),
    previewArchive: (space: string, path: string, cursor?: string) =>
      json<{ paths: string[]; next_cursor: string | null }>(
        `${spacePath(space)}/pages`,
        { query: { archive_path: path, cursor } }
      ),
    archivePage: (space: string, path: string) =>
      json<{ archived: number }>(`${spacePath(space)}/page/archive`, {
        method: 'POST',
        query: { path },
      }),
    reorderPages: (
      space: string,
      positions: { id: string; position: number }[]
    ) =>
      json<void>(
        `${spacePath(space)}/reorder`,
        mutation('POST', { positions })
      ),
    listRevisions: (space: string, path: string) =>
      json<{ revisions: WikiRevisionSummary[] }>(
        `${spacePath(space)}/page/revisions`,
        { query: { path } }
      ),
    getRevision: (space: string, path: string, revision: number) =>
      json<{
        revision: WikiRevisionSummary & { page_id: string; body_md: string };
      }>(
        `${spacePath(space)}/page/revisions/${encodePathSegment(String(revision))}`,
        { query: { path } }
      ),
    restorePage: (
      space: string,
      path: string,
      payload: {
        revision: number;
        base_revision: number;
        require_live?: true;
        expected_page_id?: string;
      }
    ) =>
      putResult(`${spacePath(space)}/page/restore`, {
        ...mutation('POST', payload),
        query: { path },
      }),
    setStar: (space: string, path: string, starred: boolean) =>
      json<{ starred: boolean }>(`${spacePath(space)}/page/star`, {
        method: starred ? 'POST' : 'DELETE',
        query: { path },
      }),
    listComments: (space: string, path: string) =>
      json<{ comments: WikiComment[] }>(`${spacePath(space)}/page/comments`, {
        query: { path },
      }),
    addComment: (space: string, path: string, body: string) =>
      json<{ comment: WikiComment }>(`${spacePath(space)}/page/comments`, {
        ...mutation('POST', { body }),
        query: { path },
      }),
    setCommentResolved: (
      space: string,
      path: string,
      commentId: string,
      resolved: boolean
    ) =>
      json<{ comment: WikiComment }>(
        `${spacePath(space)}/page/comments/${encodePathSegment(commentId)}`,
        { ...mutation('PATCH', { resolved }), query: { path } }
      ),
    deleteComment: (space: string, path: string, commentId: string) =>
      json<void>(
        `${spacePath(space)}/page/comments/${encodePathSegment(commentId)}`,
        { method: 'DELETE', query: { path } }
      ),
    /** Uploads image bytes; the server sniffs the type and strips metadata. */
    uploadAsset: (space: string, file: Blob) =>
      json<WikiAsset>(`${spacePath(space)}/assets`, {
        method: 'POST',
        body: file,
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
        },
      }),
    importPages: (space: string, input: WikiImport) =>
      json<WikiImportResponse>(
        `${spacePath(space)}/import`,
        mutation('POST', input)
      ),
    exportPages: (space: string, cursor?: string) =>
      json<WikiExportResponse>(`${spacePath(space)}/export`, {
        query: { format: 'json', cursor },
      }),
    search: (query: { q: string; space?: string; limit?: number }) =>
      json<{ hits: WikiSearchHit[] }>('/search', { query }),
    recent: () => json<{ pages: WikiActivityPage[] }>('/recent'),
    starred: () => json<{ pages: WikiStarredPage[] }>('/starred'),
  };
}

/** Exchanges a browser-only fragment capability for a scoped reader cookie. */
export async function exchangeWikiShareLink(
  token: string,
  locale: string,
  origin: string
) {
  const response = await getInternalApiClient({ baseUrl: origin }).fetch(
    '/api/v1/wiki/share/exchange',
    {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      // CORS mode keeps Origin populated with a no-referrer policy.
      mode: 'cors',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, locale }),
    }
  );
  if (!response.ok) return null;
  const data = (await response.json()) as { href?: unknown };
  return typeof data.href === 'string' ? data.href : null;
}
