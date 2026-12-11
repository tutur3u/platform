import { z } from 'zod';
import { wikiSpaceSlugPattern } from '../urls';
import { wikiSpaceRoles, wikiSpaceVisibilities } from './access';

/** Request payloads for /api/v1/workspaces/[wsId]/wiki/** (Markdown source). */

export const MAX_WIKI_MARKDOWN_BYTES = 1_000_000;
// Each Markdown byte can require a six-byte JSON escape. Allow metadata too.
export const MAX_WIKI_PAGE_PUT_BYTES = 6 * MAX_WIKI_MARKDOWN_BYTES + 16 * 1024;
export const MAX_WIKI_IMPORT_BYTES = 8 * 1024 * 1024;
/** Upper bound for one uploaded Wiki image asset. */
export const MAX_WIKI_ASSET_BYTES = 10 * 1024 * 1024;

export function wikiJsonByteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

export const wikiSourcePathSchema = z
  .string()
  .max(807)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*){0,7}$/,
    'Expected a canonical wiki path (kebab-case segments, up to eight)'
  );
export const wikiSourceSpaceSlugSchema = z.string().regex(wikiSpaceSlugPattern);
export const wikiSourceVisibilitySchema = z.enum(wikiSpaceVisibilities);
export const wikiSourceRoleSchema = z.enum(wikiSpaceRoles);
export const wikiRevisionNumberSchema = z
  .number()
  .int()
  .min(1)
  .max(2_147_483_647);
const position = z.number().int().min(-1_000_000).max(1_000_000);
const title = z.string().trim().min(1).max(200);
const icon = z
  .string()
  .trim()
  .max(64)
  .regex(/^[a-z0-9-]*$/)
  .nullish();
const markdown = z
  .string()
  .refine(
    (value) =>
      new TextEncoder().encode(value).length <= MAX_WIKI_MARKDOWN_BYTES,
    'Page body exceeds 1 MB'
  );

export const wikiSpaceCreateSchema = z.strictObject({
  slug: wikiSourceSpaceSlugSchema,
  title,
  description: z.string().max(2000).default(''),
  icon,
  visibility: wikiSourceVisibilitySchema.default('workspace'),
});

export const wikiSpaceUpdateSchema = z
  .strictObject({
    title: title.optional(),
    description: z.string().max(2000).optional(),
    icon,
    visibility: wikiSourceVisibilitySchema.optional(),
    /** true issues a new share token (revoking the old link); false clears it. */
    share_link: z.boolean().optional(),
    share_link_if_missing: z.literal(true).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update')
  .refine(
    (value) => !value.share_link_if_missing || value.share_link === true,
    'share_link_if_missing requires share_link'
  );

export const wikiSpaceMemberSchema = z.strictObject({
  user_id: z.uuid(),
  role: wikiSourceRoleSchema,
});

const wikiWriteProtectionSchema = z.strictObject({
  overwrite: z.boolean(),
  unarchive: z.boolean(),
});

export type WikiWriteProtection = z.infer<typeof wikiWriteProtectionSchema>;

/** Idempotent create-or-update by path (`ttr wiki put`). */
const wikiPageInputSchema = z.strictObject({
  path: wikiSourcePathSchema,
  title,
  body: markdown,
  position: position.optional(),
  icon,
  message: z.string().max(500).optional(),
  agent_label: z.string().max(100).optional(),
  /** When set, the save fails with 409 unless the page is at this revision. */
  base_revision: wikiRevisionNumberSchema.optional(),
  /** Exported page identity prevents a revision from authorizing another page. */
  base_page_id: z.uuid().optional(),
  /** Create missing ancestor pages as empty placeholders. */
  create_parents: z.boolean().default(false),
});

export const wikiPagePutSchema = wikiPageInputSchema.extend({
  protection: wikiWriteProtectionSchema.optional(),
});

export const wikiPageMoveSchema = z.strictObject({
  to_path: wikiSourcePathSchema,
  base_revision: wikiRevisionNumberSchema,
});

export const wikiPageReorderSchema = z.strictObject({
  positions: z
    .array(z.strictObject({ id: z.uuid(), position }))
    .min(1)
    .max(500),
});

export const wikiPageRestoreSchema = z.strictObject({
  revision: wikiRevisionNumberSchema,
  base_revision: wikiRevisionNumberSchema,
});

const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/u);

export const wikiPublicImportManifestSchema = z
  .strictObject({
    approval_sha256: sha256Hex,
    mode: z.literal('public'),
    pages: z
      .array(z.strictObject({ path: wikiSourcePathSchema, sha256: sha256Hex }))
      .min(1)
      .max(2_000),
    publishable: z.literal(true),
    source_commit: z.string().regex(/^[a-f0-9]{40}$/u),
    space_id: z.uuid(),
    workspace_id: z.uuid(),
  })
  .refine(
    ({ pages }) =>
      pages.every(
        (page, index) => index === 0 || pages[index - 1]!.path < page.path
      ),
    'Expected unique manifest pages ordered by path'
  );

export type WikiPublicImportManifest = z.infer<
  typeof wikiPublicImportManifestSchema
>;

export const wikiImportPayloadSchema = z
  .strictObject({
    dry_run: z.boolean().default(true),
    protection: wikiWriteProtectionSchema.optional(),
    pages: z.array(wikiPageInputSchema).min(1).max(200),
    public_manifest: wikiPublicImportManifestSchema.optional(),
  })
  .refine(
    ({ pages, protection }) =>
      protection !== undefined ||
      pages.every(
        (page) =>
          page.base_revision === undefined && page.base_page_id === undefined
      ),
    'Import base revisions require write protection'
  );

export const wikiImportSchema = wikiImportPayloadSchema.refine(
  (input) => wikiJsonByteLength(input) <= MAX_WIKI_IMPORT_BYTES,
  'Wiki import exceeds 8 MiB'
);

export const MAX_WIKI_COMMENT_CHARS = 10_000;

export const wikiCommentCreateSchema = z.strictObject({
  body: z.string().trim().min(1).max(MAX_WIKI_COMMENT_CHARS),
});

export const wikiCommentUpdateSchema = z.strictObject({
  resolved: z.boolean(),
});

export const wikiSearchParamsSchema = z.strictObject({
  q: z.string().trim().min(1).max(200),
  space: wikiSourceSpaceSlugSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type WikiSpaceCreate = z.infer<typeof wikiSpaceCreateSchema>;
export type WikiSpaceUpdate = z.infer<typeof wikiSpaceUpdateSchema>;
export type WikiPagePut = z.input<typeof wikiPagePutSchema>;
export type WikiImport = z.input<typeof wikiImportSchema>;

/** Response shapes shared by the API, the web app and the CLI. */
export interface WikiSpaceSummary {
  id: string;
  ws_id: string;
  slug: string;
  title: string;
  description: string;
  icon: string | null;
  visibility: z.infer<typeof wikiSourceVisibilitySchema>;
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

export type WikiPutStatus =
  | 'created'
  | 'updated'
  | 'unchanged'
  | 'conflict'
  | 'parent_missing';

export type WikiPutRefusal =
  | 'archived'
  | 'base_revision_required'
  | 'revision_mismatch'
  | 'page_mismatch'
  | 'path_exists';

export interface WikiPutResult {
  path: string;
  status: WikiPutStatus;
  reason?: WikiPutRefusal;
  page_id: string | null;
  revision: number | null;
}
