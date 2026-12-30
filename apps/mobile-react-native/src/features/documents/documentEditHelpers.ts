import { parseHttpUrl } from '../../logic/shared/url';
import type {
  DocumentFormatActionId,
  DocumentInsertKind,
  DocumentLinkValidationResult,
  DocumentMentionAttrs,
  DocumentMentionOption,
  DocumentMentionType,
  DocumentSwatchHue,
  TipTapMark,
} from './editTypes';

/** Exact 8 swatches in Flutter's order (`document_format_actions.dart:20-29`). */
export const DOCUMENT_SWATCH_HUES: readonly DocumentSwatchHue[] = [
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'green',
  'gray',
];

export const DOCUMENT_MENTION_GROUP_ORDER: readonly DocumentMentionType[] = [
  'user',
  'workspace',
  'project',
  'task',
  'date',
];

/** Exact 8 formatting groups from Flutter `documentFormatGroups` (`document_format_actions.dart:93-200`). */
export const DOCUMENT_FORMAT_TOOLBAR_GROUPS: readonly (readonly DocumentFormatActionId[])[] =
  [
    ['undo', 'redo'],
    ['heading1', 'heading2', 'heading3'],
    [
      'bold',
      'italic',
      'underline',
      'strike',
      'code',
      'subscript',
      'superscript',
    ],
    ['highlight', 'textColor'],
    ['bullets', 'numbers', 'checklist', 'quote', 'codeBlock'],
    ['outdent', 'indent'],
    ['alignLeft', 'alignCenter', 'alignRight'],
    ['link', 'divider'],
  ];

/** Exact insert items from Flutter `documentFormatGroups` (`document_format_actions.dart:201-244`). */
export const DOCUMENT_INSERT_KINDS: readonly DocumentInsertKind[] = [
  'table',
  'image',
  'camera',
  'video',
  'file',
  'mention',
];

const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const MAILTO_RECIPIENT_RE =
  /^[^\s@<>",:;()[\]\\/]+@[^\s@<>",:;()[\]\\/]+\.[^\s@<>",:;()[\]\\/]+$/;
const PLAIN_PHONE_RE = /^\+?[0-9 .\-()]+$/;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function validateWorkspaceFileLink(
  trimmed: string,
  workspaceId: string | null | undefined
): DocumentLinkValidationResult {
  const wsId = workspaceId?.trim() ?? '';
  if (wsId.length === 0) {
    return { kind: 'invalid', address: trimmed };
  }
  if (
    hasControlOrWhitespace(trimmed) ||
    trimmed.includes('\\') ||
    trimmed.includes('#')
  ) {
    return { kind: 'invalid', address: trimmed };
  }
  const qIdx = trimmed.indexOf('?');
  if (qIdx <= 0 || qIdx === trimmed.length - 1) {
    return { kind: 'invalid', address: trimmed };
  }
  const path = trimmed.slice(0, qIdx);
  const segments = path.split('/');
  if (
    segments.length !== 7 ||
    segments[0] !== '' ||
    segments[1] !== 'api' ||
    segments[2] !== 'v1' ||
    segments[3] !== 'workspaces' ||
    segments[4] !== wsId ||
    segments[5] !== 'storage' ||
    segments[6] !== 'share'
  ) {
    return { kind: 'invalid', address: trimmed };
  }
  return {
    kind: 'valid',
    scheme: 'workspace-file',
    host: null,
    displayTarget: trimmed,
    href: trimmed,
  };
}

function validateMailtoLink(trimmed: string): DocumentLinkValidationResult {
  if (hasControlOrWhitespace(trimmed)) {
    return { kind: 'invalid', address: trimmed };
  }
  const rest = trimmed.slice('mailto:'.length);
  if (rest.length === 0) {
    return { kind: 'invalid', address: trimmed };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return { kind: 'invalid', address: trimmed };
  }
  if (hasControlChars(decoded)) {
    return { kind: 'invalid', address: trimmed };
  }
  const qIdx = rest.indexOf('?');
  const recipientsRaw = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
  const recipients = recipientsRaw.split(',');
  if (recipients.length === 0) {
    return { kind: 'invalid', address: trimmed };
  }
  for (const recipient of recipients) {
    if (!MAILTO_RECIPIENT_RE.test(recipient)) {
      return { kind: 'invalid', address: trimmed };
    }
  }
  return {
    kind: 'valid',
    scheme: 'mailto',
    host: null,
    displayTarget: recipientsRaw,
    href: `mailto:${rest}`,
  };
}

function validateTelLink(trimmed: string): DocumentLinkValidationResult {
  if (hasControlChars(trimmed)) {
    return { kind: 'invalid', address: trimmed };
  }
  const rawBody = trimmed.slice('tel:'.length);
  if (rawBody.length === 0) {
    return { kind: 'invalid', address: trimmed };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawBody);
  } catch {
    return { kind: 'invalid', address: trimmed };
  }
  if (
    hasControlChars(decoded) ||
    !PLAIN_PHONE_RE.test(decoded) ||
    !/[0-9]/.test(decoded)
  ) {
    return { kind: 'invalid', address: trimmed };
  }
  return {
    kind: 'valid',
    scheme: 'tel',
    host: null,
    displayTarget: decoded.trim(),
    href: `tel:${rawBody}`,
  };
}

export interface ValidateDocumentLinkOptions {
  /** Active workspace id; required to allow own-workspace `/api/v1/workspaces/<wsId>/storage/share?...` file links. */
  readonly workspaceId?: string | null;
  /** Whether empty input returns `{ kind: 'clear' }` (default `true`). */
  readonly allowEmpty?: boolean;
  /** Whether bare hosts without a scheme get `https://` prefixed (default `true`). */
  readonly autoPrefixHttps?: boolean;
}

/**
 * Shared link validator for documents and notes, used both when entering/editing
 * a link and before opening one:
 * - Checked `http://` and `https://` URLs (exposes parsed `host`).
 * - Checked `mailto:` addresses.
 * - Plain `tel:` phone numbers (after percent-decoding, only digits, spaces,
 *   dots, hyphens, brackets, and at most one leading `+`).
 * - Own workspace's storage share file links (`/api/v1/workspaces/<wsId>/storage/share?...`),
 *   which the host resolves through its authenticated session.
 * - Refuses every other scheme or malformed address and returns the address for display.
 */
export function validateDocumentLinkInput(
  raw: string,
  options?: ValidateDocumentLinkOptions
): DocumentLinkValidationResult {
  const trimmed = raw.trim();
  const allowEmpty = options?.allowEmpty ?? true;
  const autoPrefixHttps = options?.autoPrefixHttps ?? true;

  if (trimmed.length === 0) {
    return allowEmpty ? { kind: 'clear' } : { kind: 'invalid', address: '' };
  }

  if (trimmed.startsWith('/api/v1/workspaces/')) {
    return validateWorkspaceFileLink(trimmed, options?.workspaceId);
  }

  if (EXPLICIT_SCHEME_RE.test(trimmed)) {
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('mailto:')) {
      return validateMailtoLink(trimmed);
    }
    if (lower.startsWith('tel:')) {
      return validateTelLink(trimmed);
    }
    if (!lower.startsWith('https://') && !lower.startsWith('http://')) {
      return { kind: 'invalid', address: trimmed };
    }
    const parsed = parseHttpUrl(trimmed);
    if (!parsed) {
      return { kind: 'invalid', address: trimmed };
    }
    return {
      kind: 'valid',
      scheme: parsed.scheme,
      host: parsed.host,
      displayTarget: parsed.host,
      href: parsed.href,
    };
  }

  if (!autoPrefixHttps || trimmed.startsWith('/')) {
    return { kind: 'invalid', address: trimmed };
  }

  const parsed = parseHttpUrl(`https://${trimmed}`);
  if (!parsed) {
    return { kind: 'invalid', address: trimmed };
  }

  return {
    kind: 'valid',
    scheme: parsed.scheme,
    host: parsed.host,
    displayTarget: parsed.host,
    href: parsed.href,
  };
}

/** Returns the trimmed URL only if it is a checked `https://` URL with a valid host. */
export function resolveCheckedHttpsAvatarUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  return parsed && parsed.scheme === 'https' ? parsed.href : null;
}

/** Builds the web-compatible highlight mark for a swatch hue (`document_format_actions.dart:277-286`). */
export function buildHighlightMark(hue: DocumentSwatchHue): TipTapMark {
  return {
    type: 'highlight',
    attrs: {
      color: `var(--calendar-bg-${hue})`,
      textColor: `var(--${hue})`,
    },
  };
}

/** Builds the web-compatible textStyle color mark (`document_format_actions.dart:293-295`). */
export function buildTextColorMark(hue: DocumentSwatchHue): TipTapMark {
  return {
    type: 'textStyle',
    attrs: {
      color: `var(--${hue})`,
    },
  };
}

/** Removes highlight marks while preserving any separate `textStyle` mark (`document_format_actions.dart:303-336`). */
export function clearHighlightFromMarks(
  marks: readonly TipTapMark[]
): readonly TipTapMark[] {
  return marks.filter((mark) => mark.type !== 'highlight');
}

const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatWebDate(date: Date): string {
  const month = MONTHS_EN[date.getMonth()] ?? 'Jan';
  return `${month} ${date.getDate()}, ${date.getFullYear()}`;
}

/**
 * Date shortcuts matching Flutter `documentDateMentionOptions` (`document_mentions.dart:68-82`).
 */
export function getDateMentionOptions(
  now: Date
): readonly DocumentMentionOption[] {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() + 1
  );
  const nextWeek = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() + 7
  );
  const nextMonth = new Date(
    day.getFullYear(),
    day.getMonth() + 1,
    day.getDate()
  );

  return [
    { id: 'today', label: 'Today', subtitle: formatWebDate(day), type: 'date' },
    {
      id: 'tomorrow',
      label: 'Tomorrow',
      subtitle: formatWebDate(tomorrow),
      type: 'date',
    },
    {
      id: 'next-week',
      label: 'Next week',
      subtitle: formatWebDate(nextWeek),
      type: 'date',
    },
    {
      id: 'next-month',
      label: 'Next month',
      subtitle: formatWebDate(nextMonth),
      type: 'date',
    },
  ];
}

/** Builds a custom date mention matching Flutter `documentCustomDateMention` (`document_mentions.dart:85-90`). */
export function createCustomDateMention(date: Date): DocumentMentionOption {
  return {
    id: `custom-${date.toISOString()}`,
    label: formatWebDate(date),
    type: 'date',
  };
}

/** Builds mention node attributes matching Flutter `documentMentionAttrs` (`document_mentions.dart:41-60`). */
export function buildDocumentMentionAttrs(
  option: DocumentMentionOption
): DocumentMentionAttrs {
  const isTask = option.type === 'task';
  return {
    userId: option.type === 'user' ? option.id : null,
    entityId: option.id,
    entityType: option.type,
    displayName:
      isTask && option.displayNumber != null
        ? String(option.displayNumber)
        : option.label,
    avatarUrl: option.avatarUrl ?? null,
    subtitle: isTask ? option.label : (option.subtitle ?? null),
    priority: isTask ? (option.priority ?? null) : null,
    listColor: isTask ? (option.listColor ?? null) : null,
    assignees:
      isTask && option.assignees != null
        ? JSON.stringify(option.assignees)
        : null,
    workspaceId: isTask ? (option.workspaceId ?? null) : null,
  };
}

/** Filters mention options by localized label, stored label, or subtitle (`document_mentions.dart:122-137`). */
export function filterDocumentMentions(
  options: readonly DocumentMentionOption[],
  query: string,
  labelOf?: (option: DocumentMentionOption) => string
): readonly DocumentMentionOption[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return options;
  return options.filter((option) => {
    const shown = (labelOf ? labelOf(option) : option.label).toLowerCase();
    const raw = option.label.toLowerCase();
    const subtitle = (option.subtitle ?? '').toLowerCase();
    return shown.includes(q) || raw.includes(q) || subtitle.includes(q);
  });
}

/** Merges base options with async task search results without duplicating by id (`document_mention_sheet.dart:102-112`). */
export function mergeMentionOptions(
  local: readonly DocumentMentionOption[],
  found: readonly DocumentMentionOption[]
): readonly DocumentMentionOption[] {
  const known = new Set(local.map((option) => `${option.type}:${option.id}`));
  const merged: DocumentMentionOption[] = [...local];
  for (const item of found) {
    const key = `${item.type}:${item.id}`;
    if (!known.has(key)) {
      known.add(key);
      merged.push(item);
    }
  }
  return merged;
}

/** Whether a typed `@` starts a mention (`document_mentions.dart:141-147`). */
export function startsDocumentMention(text: string, offset: number): boolean {
  if (offset < 0 || offset >= text.length || text[offset] !== '@') return false;
  if (offset === 0) return true;
  const before = text[offset - 1];
  return before === ' ' || before === '\n' || before === '\t';
}
