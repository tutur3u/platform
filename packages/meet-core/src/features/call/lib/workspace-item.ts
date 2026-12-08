/**
 * The `workspace-item` Meet activity: a reference to a Doc, Sheet, Slide deck,
 * Task or Calendar event/agenda that a manager shares into the room.
 *
 * Framework-free so the server, the UI and tests share one allowlist. The
 * stored reference is only `{ app, itemKind, wsId, itemId }`; titles and links
 * are resolved per viewer on the server, never stored and never sent to a
 * viewer who cannot open the item. The SQL check in the migration
 * `meet_workspace_item_activity` mirrors this allowlist; keep them in step.
 */
import { z } from 'zod';

export const WORKSPACE_ITEM_ACTIVITY_KIND = 'workspace-item' as const;

export const WORKSPACE_ITEM_APPS = [
  'docs',
  'sheets',
  'slides',
  'tasks',
  'calendar',
] as const;
export type WorkspaceItemApp = (typeof WORKSPACE_ITEM_APPS)[number];

export const WORKSPACE_ITEM_KINDS = [
  'doc',
  'sheet',
  'deck',
  'task',
  'event',
  'agenda',
] as const;
export type WorkspaceItemKind = (typeof WORKSPACE_ITEM_KINDS)[number];

/** Each app's item kinds. Task boards are not shareable in this version. */
export const WORKSPACE_ITEM_PAIRS: Readonly<
  Record<WorkspaceItemApp, readonly WorkspaceItemKind[]>
> = {
  docs: ['doc'],
  sheets: ['sheet'],
  slides: ['deck'],
  tasks: ['task'],
  calendar: ['event', 'agenda'],
};

/** The stored title. Real titles are read per viewer and never stored. */
export const WORKSPACE_ITEM_STORED_TITLE = 'Shared item';

/** Bytes of serialized metadata the database accepts for this kind. */
export const WORKSPACE_ITEM_METADATA_MAX_BYTES = 512;

/** Longest title returned on a full card. */
export const WORKSPACE_ITEM_TITLE_MAX_LENGTH = 120;

const LOWER_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const uuidField = z
  .string()
  .transform((value) => value.toLowerCase())
  .pipe(z.string().regex(LOWER_UUID));

export function isWorkspaceItemPair(app: string, itemKind: string) {
  return (
    Object.hasOwn(WORKSPACE_ITEM_PAIRS, app) &&
    (
      WORKSPACE_ITEM_PAIRS[app as WorkspaceItemApp] as readonly string[]
    ).includes(itemKind)
  );
}

/**
 * The only metadata a `workspace-item` instance may store. Unknown keys are
 * refused (not dropped). An agenda has no item of its own, so its `itemId` is
 * the workspace id.
 */
export const workspaceItemRefSchema = z
  .strictObject({
    app: z.enum(WORKSPACE_ITEM_APPS),
    itemKind: z.enum(WORKSPACE_ITEM_KINDS),
    wsId: uuidField,
    itemId: uuidField,
  })
  .refine((ref) => isWorkspaceItemPair(ref.app, ref.itemKind), {
    message: 'Unsupported app and item kind',
  })
  .refine((ref) => ref.itemKind !== 'agenda' || ref.itemId === ref.wsId, {
    message: 'An agenda references its workspace',
  });

export type WorkspaceItemRef = z.infer<typeof workspaceItemRefSchema>;

/** The parsed reference, or null for anything outside the allowlist. */
export function parseWorkspaceItemRef(value: unknown): WorkspaceItemRef | null {
  const parsed = workspaceItemRefSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * What one viewer receives for a `workspace-item` instance (its `card`). A
 * generic card carries nothing about the item: no app, title, workspace id,
 * item id or link. `title` may be empty (an untitled doc, or an agenda): the
 * UI shows its own localized label then.
 */
export type WorkspaceItemCard =
  | {
      access: 'full';
      app: WorkspaceItemApp;
      itemKind: WorkspaceItemKind;
      title: string;
      href: string;
    }
  | { access: 'generic' };

/** Error codes the instances route returns for this kind. */
export const WORKSPACE_ITEM_ERROR_CODES = {
  /** Missing, forbidden, wrong workspace or malformed: one answer for all. */
  forbidden: 'workspace_item_forbidden',
  /** The kind is not available yet (migration not applied, or app flag off). */
  unavailable: 'workspace_item_unavailable',
} as const;
