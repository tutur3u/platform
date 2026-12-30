export interface SlidesAccess {
  readonly canRead: boolean;
  readonly canEdit: boolean;
  readonly canManage: boolean;
}

export type SlidesSaveState = 'saved' | 'dirty' | 'saving' | 'error';

export type SlidesEditorPane = 'edit' | 'preview';

export interface SlidesMarkdownSlide {
  readonly markdown: string;
  readonly speakerNotes: string;
  readonly startOffset: number;
}

/**
 * Full presentation record loaded from `/api/v1/workspaces/:wsId/office/items/:itemId`.
 * Unknown fields inside `content` are preserved verbatim when saving.
 */
export interface SlidesEditableDeck {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly revision: number;
  readonly contentSchema: string | null;
  readonly contentSchemaVersion: number;
  readonly content: unknown;
  /** False when the record came from a list row without loaded content. */
  readonly hasContent?: boolean;
}

export type SlidesParsedContent =
  | {
      readonly supported: true;
      readonly markdown: string;
      /** Non-markdown keys on the server `content` object, preserved unchanged on save. */
      readonly extraContent: Readonly<Record<string, unknown>> | null;
    }
  | {
      readonly supported: false;
    };

/**
 * Exact body accepted by `PUT /api/v1/workspaces/:wsId/office/items/:itemId/content`
 * (`apps/web/src/lib/office/input.ts` `saveInput` strictObject and Flutter `OfficeRepository.saveContent`).
 */
export interface SlidesSaveBody {
  readonly content: Readonly<Record<string, unknown>>;
  readonly content_schema_version: 1;
  readonly base_revision: number;
  readonly checkpoint: true;
}

export interface SlidesSaveRequest {
  readonly itemId: string;
  readonly body: SlidesSaveBody;
}

export type SlidesSaveResult =
  | { readonly status: 'saved'; readonly revision: number }
  | { readonly status: 'conflict'; readonly currentRevision?: number }
  | { readonly status: 'error'; readonly message?: string };

/**
 * Exact body accepted by `PATCH /api/v1/workspaces/:wsId/office/items/:itemId`
 * (`apps/web/src/lib/office/input.ts` `updateInput` strictObject and Flutter `OfficeRepository.renameItem`).
 */
export interface SlidesRenameBody {
  readonly title: string;
}

export interface SlidesRenameRequest {
  readonly itemId: string;
  readonly body: SlidesRenameBody;
}

export interface SlidesRenameResult {
  readonly title: string;
}

/** Checked image source returned by the host before rendering an image in preview. */
export interface SlidesCheckedImageSource {
  readonly uri: string;
}

export type SlidesImageSourceResolver = (
  src: string
) => SlidesCheckedImageSource | null;

export interface ParsedHttpsSlideUrl {
  readonly href: string;
  readonly host: string;
}
