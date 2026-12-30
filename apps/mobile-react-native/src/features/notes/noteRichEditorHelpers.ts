import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';
import type { DocumentLinkScheme } from '../documents/editTypes';
import {
  extractNoteChecklistItems,
  extractNoteExternalLinks,
  extractNoteMentions,
  validateNoteLinkUrl,
} from './noteChecklistAndLinks';
import { buildDefaultNoteTableNode } from './noteModel';
import type { NoteLinkOption } from './partsTypes';
import type {
  NoteChecklistCursorSelection,
  NoteChecklistItem,
  NoteEditorCommand,
  NoteExternalLinkItem,
  NoteFormatActionId,
  NoteLinkDialogMode,
  NoteMentionTarget,
  StoredNoteModel,
} from './editTypes';

export interface NoteLinkDialogState {
  readonly visible: boolean;
  readonly mode: NoteLinkDialogMode;
  readonly target: NoteExternalLinkItem | null;
}

export const CLOSED_LINK_DIALOG_STATE: NoteLinkDialogState = {
  visible: false,
  mode: 'insert',
  target: null,
};

export type NoteExternalLinkCheckResult =
  | {
      readonly ok: true;
      readonly href: string;
      readonly scheme: DocumentLinkScheme;
    }
  | {
      readonly ok: false;
      readonly errorMessage: string;
    };

export function validateNoteExternalLink(
  href: string,
  workspaceId: string | null,
  locale: Locale
): NoteExternalLinkCheckResult {
  const m = getMessages(locale);
  const validated = validateNoteLinkUrl(href, {
    workspaceId,
    allowEmpty: false,
    autoPrefixHttps: false,
  });
  if (validated.kind !== 'valid') {
    return {
      ok: false,
      errorMessage: formatMessage(
        m.documentsLinkInvalid,
        {
          address:
            (validated.kind === 'invalid' && validated.address) || href.trim(),
        },
        locale
      ),
    };
  }
  return {
    ok: true,
    href: validated.href,
    scheme: validated.scheme,
  };
}

export function extractCreatedTaskId(result: unknown): string {
  if (typeof result === 'string') {
    return result.trim();
  }
  if (result && typeof result === 'object' && 'id' in result) {
    return String((result as { readonly id: unknown }).id).trim();
  }
  return '';
}

export function extractNoteEditorCollections(
  model: StoredNoteModel,
  options: {
    readonly isNoPermission: boolean;
    readonly workspaceId: string | null;
    readonly authorizedWorkspaceLinks?: readonly NoteLinkOption[];
  }
): {
  readonly checklistItems: readonly NoteChecklistItem[];
  readonly externalLinks: readonly NoteExternalLinkItem[];
  readonly mentions: readonly NoteMentionTarget[];
} {
  if (options.isNoPermission) {
    return { checklistItems: [], externalLinks: [], mentions: [] };
  }
  const checklistItems = extractNoteChecklistItems(model);
  if (model.documentModel.kind !== 'tiptap') {
    return { checklistItems, externalLinks: [], mentions: [] };
  }
  return {
    checklistItems,
    externalLinks: extractNoteExternalLinks(model.documentModel.doc, {
      workspaceId: options.workspaceId,
    }),
    mentions: extractNoteMentions(model.documentModel.doc, {
      workspaceId: options.workspaceId,
      authorizedLinks: options.authorizedWorkspaceLinks,
    }),
  };
}

export type NoteToolbarResolution =
  | { readonly kind: 'notice'; readonly message: string }
  | { readonly kind: 'task'; readonly selection: NoteChecklistCursorSelection }
  | { readonly kind: 'link-dialog' }
  | {
      readonly kind: 'command';
      readonly build: (id: number) => NoteEditorCommand;
    };

export function resolveNoteToolbarAction(
  action: NoteFormatActionId,
  options: {
    readonly activeCursorOffset: number;
    readonly getSelectedChecklistItem: (
      cursorOffset: number
    ) => NoteChecklistCursorSelection | null;
    readonly selectChecklistMessage: string;
  }
): NoteToolbarResolution {
  if (action === 'convertToTask') {
    const selected = options.getSelectedChecklistItem(
      options.activeCursorOffset
    );
    if (!selected) {
      return { kind: 'notice', message: options.selectChecklistMessage };
    }
    return { kind: 'task', selection: selected };
  }
  if (action === 'insertLink') {
    return { kind: 'link-dialog' };
  }
  if (action === 'insertTable') {
    return {
      kind: 'command',
      build: (id) => ({
        id,
        kind: 'insert-table',
        table: buildDefaultNoteTableNode(),
      }),
    };
  }
  return {
    kind: 'command',
    build: (id) => ({ id, kind: 'format', action }),
  };
}

export interface NoteRichEditorViewState {
  readonly effectiveGateStatus: ScreenStatus;
  readonly showReadOnlyFormattedBanner: boolean;
  readonly canShowEditToggle: boolean;
  readonly screenTitle: string;
}

export function resolveNoteRichEditorViewState(params: {
  readonly status: ScreenStatus;
  readonly isNoPermission: boolean;
  readonly effectiveCanEdit: boolean;
  readonly activeNoteId: string | null;
  readonly hasFormatting: boolean;
  readonly canEditBody: boolean;
  readonly hasEditorSurface: boolean;
  readonly locale: Locale;
}): NoteRichEditorViewState {
  const m = getMessages(params.locale);
  const effectiveGateStatus: ScreenStatus = params.isNoPermission
    ? 'no-permission'
    : params.status === 'ready' && params.activeNoteId === null
      ? 'empty'
      : params.status;

  const showReadOnlyFormattedBanner =
    effectiveGateStatus === 'ready' &&
    params.effectiveCanEdit &&
    params.hasFormatting &&
    !params.canEditBody;

  const canShowEditToggle =
    effectiveGateStatus === 'ready' &&
    params.canEditBody &&
    params.hasFormatting &&
    params.hasEditorSurface;

  const screenTitle =
    params.isNoPermission || params.activeNoteId === null
      ? m.notesTitle
      : m.notesEdit;

  return {
    effectiveGateStatus,
    showReadOnlyFormattedBanner,
    canShowEditToggle,
    screenTitle,
  };
}
