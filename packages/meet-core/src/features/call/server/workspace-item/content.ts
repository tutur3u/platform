import 'server-only';
import type {
  OfficeAccess,
  OfficeContent,
  OfficeVisibility,
} from '@tuturuuu/internal-api/office';
import { docsPilotDocuments } from '@tuturuuu/realtime/documents';
import { accountPrivateRpc } from '@tuturuuu/utils/account-benefits-server';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { MAX_OFFICE_CONTENT_BYTES } from '@tuturuuu/utils/office-request-policy';
import { z } from 'zod';
import { MeetCallAccessError } from '../../lib/call-access';
import {
  parseWorkspaceItemRef,
  WORKSPACE_ITEM_TITLE_MAX_LENGTH,
  type WorkspaceItemRef,
} from '../../lib/workspace-item';
import { buildWorkspaceItemHref } from '../../lib/workspace-item-routes';
import { resolveMeetOfficeAccess } from './access';
import * as iq from './item-queries';
import {
  isDocsHeld,
  workspaceItemRefusal,
  workspaceItemUnavailable,
} from './link';
import { workspaceItemOrigins } from './present';
import * as q from './queries';

const OFFICE_KIND = { sheets: 'sheet', slides: 'slides' } as const;
const MAX_DOC_CONTENT_BYTES = 5 * 1024 * 1024;

export type EmbeddedWorkspaceItemContent =
  | {
      app: 'docs';
      itemKind: 'doc';
      instanceId: string;
      wsId: string;
      itemId: string;
      title: string;
      href: string;
      personal: boolean;
      access: OfficeAccess;
      realtime: boolean;
      document: {
        id: string;
        name: string;
        content: string | null;
        isPublic: boolean;
        updatedAt: string | null;
      };
    }
  | {
      app: 'sheets' | 'slides';
      itemKind: 'sheet' | 'deck';
      instanceId: string;
      wsId: string;
      itemId: string;
      title: string;
      href: string;
      personal: boolean;
      access: OfficeAccess;
      item: {
        id: string;
        kind: 'sheet' | 'slides';
        title: string;
        content: OfficeContent;
        contentSchema: 'sheet' | 'slides' | null;
        contentSchemaVersion: number;
        revision: number;
        visibility: OfficeVisibility;
        updatedAt: string;
      };
    };

export const workspaceItemSaveSchema = z.discriminatedUnion('app', [
  z
    .strictObject({
      app: z.literal('docs'),
      instanceId: z.uuid(),
      name: z
        .string()
        .trim()
        .min(1)
        .max(WORKSPACE_ITEM_TITLE_MAX_LENGTH)
        .optional(),
      content: z.string().optional(),
      baseUpdatedAt: z.string().min(1).max(64).optional(),
    })
    .refine(
      (value) => value.name !== undefined || value.content !== undefined,
      { message: 'Provide name or content' }
    ),
  z.strictObject({
    app: z.enum(['sheets', 'slides']),
    instanceId: z.uuid(),
    title: z
      .string()
      .trim()
      .min(1)
      .max(WORKSPACE_ITEM_TITLE_MAX_LENGTH)
      .optional(),
    content: z.unknown(),
    contentSchemaVersion: z.number().int().min(1).max(100),
    baseRevision: z.number().int().min(0),
  }),
]);

export type WorkspaceItemSaveInput = z.infer<typeof workspaceItemSaveSchema>;

export type WorkspaceItemSaveResponse =
  | { status: 'saved'; updatedAt?: string | null; revision?: number }
  | {
      status: 'conflict';
      code:
        | 'DOCUMENT_VERSION_CONFLICT'
        | 'DOCS_ROOM_ACTIVE'
        | 'OFFICE_REVISION_CONFLICT';
      updatedAt?: string | null;
      currentRevision?: number;
    };

async function isDocsRealtimeAvailable(wsId: string, documentId: string) {
  const rawUrl = process.env.DOCS_REALTIME_WORKER_URL;
  const expiresAt = Date.parse(process.env.DOCS_REALTIME_LEASE_END ?? '');
  if (!rawUrl || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return false;
  }
  if (
    !docsPilotDocuments(process.env.DOCS_REALTIME_DOCUMENT_IDS).has(documentId)
  ) {
    return false;
  }
  const flag = await getFeatureFlag(wsId, 'ENABLE_DOCS_REALTIME').catch(
    () => false
  );
  if (!flag) return false;
  return accountPrivateRpc<boolean>('docs_realtime_available', {
    p_document: documentId,
  }).catch(() => false);
}

type EmbeddedWorkspaceItemRef = WorkspaceItemRef & {
  app: 'docs' | 'sheets' | 'slides';
};

function parseEmbeddedRef(
  metadata: unknown,
  meetingWsId: string
): EmbeddedWorkspaceItemRef {
  const ref = parseWorkspaceItemRef(metadata);
  if (
    !ref ||
    ref.wsId !== meetingWsId ||
    (ref.app !== 'docs' && ref.app !== 'sheets' && ref.app !== 'slides')
  ) {
    throw workspaceItemRefusal();
  }
  if (isDocsHeld(ref)) throw workspaceItemUnavailable();
  return ref as EmbeddedWorkspaceItemRef;
}

/**
 * Loads the embedded content and viewer capabilities for one meeting
 * `workspace-item` instance. The server resolves the reference from the stored
 * instance (never client-supplied item ids) and evaluates the owning app's
 * read/edit/manage rules fresh on every request.
 */
export async function readWorkspaceItemContent(input: {
  viewerId: string;
  meetingWsId: string;
  instanceId: string;
  metadata: unknown;
}): Promise<EmbeddedWorkspaceItemContent> {
  const ref = parseEmbeddedRef(input.metadata, input.meetingWsId);
  const workspace = await q.readWorkspace(ref.wsId);
  if (
    !workspace ||
    (workspace.personal && workspace.creatorId !== input.viewerId)
  ) {
    throw workspaceItemRefusal();
  }
  const origins = await workspaceItemOrigins();
  const href = buildWorkspaceItemHref(
    { ...ref, personal: workspace.personal },
    origins
  );
  if (!href) throw workspaceItemRefusal();

  if (ref.app === 'docs') {
    if (!(await q.isWorkspaceMember(ref.wsId, input.viewerId))) {
      throw workspaceItemRefusal();
    }
    if (
      !(await q.hasWorkspacePermission(
        ref.wsId,
        input.viewerId,
        'manage_documents'
      ))
    ) {
      throw workspaceItemRefusal();
    }
    const doc = await iq.readDocumentDetail(ref.wsId, ref.itemId);
    if (!doc) throw workspaceItemRefusal();
    const realtime = await isDocsRealtimeAvailable(ref.wsId, doc.id);
    return {
      app: 'docs',
      itemKind: 'doc',
      instanceId: input.instanceId,
      wsId: ref.wsId,
      itemId: doc.id,
      title: doc.name.trim().slice(0, WORKSPACE_ITEM_TITLE_MAX_LENGTH),
      href,
      personal: workspace.personal,
      access: { canRead: true, canEdit: true, canManage: true },
      realtime,
      document: {
        id: doc.id,
        name: doc.name,
        content: doc.content,
        isPublic: doc.is_public,
        updatedAt: doc.updated_at,
      },
    };
  }

  const kind = OFFICE_KIND[ref.app];
  if (!(await q.officeKindEnabled(ref.wsId, kind))) {
    throw workspaceItemUnavailable();
  }
  const member = await q.isWorkspaceMember(ref.wsId, input.viewerId);
  const canManageDocuments =
    member &&
    (await q.hasWorkspacePermission(
      ref.wsId,
      input.viewerId,
      'manage_documents'
    ));
  const item = await iq.readOfficeItemDetail(ref.wsId, kind, ref.itemId);
  if (!item) throw workspaceItemRefusal();
  const roles = await q.readOfficeRoles(input.viewerId, [item.id]);
  const access = resolveMeetOfficeAccess(item, {
    userId: input.viewerId,
    member,
    canManageDocuments,
    role: roles.get(item.id) ?? null,
  });
  if (!access.canRead) throw workspaceItemRefusal();

  return {
    app: ref.app,
    itemKind: ref.app === 'sheets' ? 'sheet' : 'deck',
    instanceId: input.instanceId,
    wsId: ref.wsId,
    itemId: item.id,
    title: (item.title ?? '').trim().slice(0, WORKSPACE_ITEM_TITLE_MAX_LENGTH),
    href,
    personal: workspace.personal,
    access,
    item: {
      id: item.id,
      kind: item.kind,
      title: item.title ?? '',
      content: item.content,
      contentSchema: item.content_schema,
      contentSchemaVersion: item.content_schema_version,
      revision: item.revision,
      visibility: item.visibility,
      updatedAt: item.updated_at,
    },
  };
}

/**
 * Saves edits to an embedded Doc, Sheet or Slide deck under the owning app's
 * write permission and optimistic-concurrency checks.
 */
export async function saveWorkspaceItemContent(input: {
  actorId: string;
  meetingWsId: string;
  metadata: unknown;
  save: WorkspaceItemSaveInput;
}): Promise<WorkspaceItemSaveResponse> {
  const ref = parseEmbeddedRef(input.metadata, input.meetingWsId);
  if (ref.app !== input.save.app) throw workspaceItemRefusal();

  const workspace = await q.readWorkspace(ref.wsId);
  if (
    !workspace ||
    (workspace.personal && workspace.creatorId !== input.actorId)
  ) {
    throw workspaceItemRefusal();
  }

  if (input.save.app === 'docs') {
    if (
      input.save.content !== undefined &&
      Buffer.byteLength(input.save.content, 'utf8') > MAX_DOC_CONTENT_BYTES
    ) {
      throw new MeetCallAccessError(413, 'Document content too large');
    }
    if (!(await q.isWorkspaceMember(ref.wsId, input.actorId))) {
      throw workspaceItemRefusal();
    }
    if (
      !(await q.hasWorkspacePermission(
        ref.wsId,
        input.actorId,
        'manage_documents'
      ))
    ) {
      throw workspaceItemRefusal();
    }
    const result = await iq.updateDocumentContent(ref.wsId, ref.itemId, {
      name: input.save.name,
      content: input.save.content,
      baseUpdatedAt: input.save.baseUpdatedAt,
    });
    if (result.status === 'not_found') throw workspaceItemRefusal();
    if (result.status === 'room_active') {
      return { status: 'conflict', code: 'DOCS_ROOM_ACTIVE' };
    }
    if (result.status === 'conflict') {
      return {
        status: 'conflict',
        code: 'DOCUMENT_VERSION_CONFLICT',
        updatedAt: result.updatedAt,
      };
    }
    return { status: 'saved', updatedAt: result.updatedAt };
  }

  const serialized = JSON.stringify(input.save.content ?? null);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_OFFICE_CONTENT_BYTES) {
    throw new MeetCallAccessError(413, 'Office content too large');
  }

  const kind = OFFICE_KIND[input.save.app];
  if (!(await q.officeKindEnabled(ref.wsId, kind))) {
    throw workspaceItemUnavailable();
  }
  const member = await q.isWorkspaceMember(ref.wsId, input.actorId);
  const canManageDocuments =
    member &&
    (await q.hasWorkspacePermission(
      ref.wsId,
      input.actorId,
      'manage_documents'
    ));
  const item = await iq.readOfficeItemDetail(ref.wsId, kind, ref.itemId);
  if (!item) throw workspaceItemRefusal();
  const roles = await q.readOfficeRoles(input.actorId, [item.id]);
  const access = resolveMeetOfficeAccess(item, {
    userId: input.actorId,
    member,
    canManageDocuments,
    role: roles.get(item.id) ?? null,
  });
  if (!access.canEdit) throw workspaceItemRefusal();

  const saved = await iq.saveOfficeItemContent(
    ref.wsId,
    item.id,
    input.actorId,
    {
      content: input.save.content as OfficeContent,
      contentSchemaVersion: input.save.contentSchemaVersion,
      baseRevision: input.save.baseRevision,
    }
  );
  if (saved.status === 'not_found') throw workspaceItemRefusal();
  if (saved.status === 'conflict') {
    return {
      status: 'conflict',
      code: 'OFFICE_REVISION_CONFLICT',
      currentRevision: saved.currentRevision,
    };
  }
  if (input.save.title !== undefined && input.save.title !== item.title) {
    await iq.updateOfficeItemTitle(
      ref.wsId,
      item.id,
      input.actorId,
      input.save.title
    );
  }
  return { status: 'saved', revision: saved.revision };
}
