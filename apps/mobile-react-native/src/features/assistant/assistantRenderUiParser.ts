import type { Locale } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
} from '../../logic/finance/amountExpression';
import { decimalStringToRational } from '../../logic/shared/money';
import type { AssistantChangePreviewField } from './chatTypes';

export interface RenderUiElementNode {
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly bindings: Readonly<Record<string, unknown>>;
  readonly children: readonly string[];
}

export interface RenderUiSpec {
  readonly root: string;
  readonly elements: Readonly<Record<string, RenderUiElementNode>>;
}

const MAX_SPEC_NODES = 120;
const MAX_PLAIN_TEXT_LENGTH = 2_000;
const MAX_STRINGIFY_DEPTH = 5;
const MAX_FORM_SCAN_DEPTH = 12;
export const MAX_TIME_TRACKING_FILES = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Safely resolves a `render_ui` spec from untrusted tool output, matching Flutter
 * `_resolveRenderUiSpec` (`assistant_render_ui.dart:1430-1474`) with cycle and size bounds.
 */
export function resolveRenderUiSpec(output: unknown): RenderUiSpec | null {
  const queue: unknown[] = [output];
  const seen = new Set<object>();
  let steps = 0;

  while (queue.length > 0 && steps < 64) {
    steps += 1;
    const current = queue.shift();
    if (current === null || current === undefined) continue;

    if (typeof current === 'string') {
      const trimmed = current.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          queue.push(JSON.parse(trimmed));
        } catch {
          // Malformed JSON is not a valid render_ui spec.
        }
      }
      continue;
    }

    if (!isRecord(current)) continue;
    if (seen.has(current)) continue;
    seen.add(current);

    if (typeof current.root === 'string' && isRecord(current.elements)) {
      const rawElements = current.elements;
      const elements: Record<string, RenderUiElementNode> = {};
      let count = 0;
      for (const [id, rawNode] of Object.entries(rawElements)) {
        if (count >= MAX_SPEC_NODES) break;
        if (!isRecord(rawNode)) continue;
        const type = typeof rawNode.type === 'string' ? rawNode.type : '';
        const props = isRecord(rawNode.props) ? rawNode.props : {};
        const bindings = isRecord(rawNode.bindings) ? rawNode.bindings : {};
        const children = Array.isArray(rawNode.children)
          ? rawNode.children.filter(
              (item): item is string => typeof item === 'string'
            )
          : [];
        elements[id] = { type, props, bindings, children };
        count += 1;
      }
      if (elements[current.root] !== undefined) {
        return { root: current.root, elements };
      }
      return null;
    }

    for (const key of [
      'spec',
      'output',
      'result',
      'data',
      'payload',
      'json_schema',
      'schema',
      'json',
    ] as const) {
      const candidate = current[key];
      if (candidate !== undefined && candidate !== null) {
        queue.push(candidate);
      }
    }
  }

  return null;
}

/**
 * Formats any unknown or malformed tool result as safe plain text without crashing,
 * handling cycles, BigInt, deeply nested objects, and oversized payloads.
 */
export function formatUnknownResultAsPlainText(value: unknown): string {
  const seen = new Set<object>();

  function render(node: unknown, depth: number): string {
    if (node === null || node === undefined) return '';
    if (typeof node === 'string') return node;
    if (typeof node === 'number' || typeof node === 'boolean') {
      return String(node);
    }
    if (typeof node === 'bigint') return node.toString();
    if (typeof node !== 'object') return String(node);
    if (seen.has(node)) return '[circular]';
    if (depth >= MAX_STRINGIFY_DEPTH) return '…';
    seen.add(node);

    if (Array.isArray(node)) {
      return node
        .slice(0, 20)
        .map((item) => render(item, depth + 1))
        .filter((s) => s.length > 0)
        .join(', ');
    }

    const entries = Object.entries(node as Record<string, unknown>).slice(
      0,
      20
    );
    return entries
      .map(([key, val]) => {
        const rendered = render(val, depth + 1);
        return rendered.length > 0 ? `${key}: ${rendered}` : '';
      })
      .filter((s) => s.length > 0)
      .join('\n');
  }

  const raw = render(value, 0).trim();
  if (raw.length <= MAX_PLAIN_TEXT_LENGTH) return raw;
  return `${raw.slice(0, MAX_PLAIN_TEXT_LENGTH)}…`;
}

/**
 * Parses a plain server decimal or finite number from tool output
 * without treating it as locale-typed user input.
 */
export function parseRenderUiNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const rational = decimalStringToRational(trimmed);
  if (!rational) return null;
  const result = Number(rational.num) / Number(rational.den);
  return Number.isFinite(result) ? result : null;
}

/**
 * Reads the amount of a form with the shared amount reader. An amount that may
 * mean a thousandth of itself, such as `100,000`, is refused instead of guessed.
 */
export function parseRenderUiAmount(
  value: unknown,
  locale: Locale
): number | null {
  if (typeof value !== 'string') return parseRenderUiNumber(value);
  const normalized = normalizeAmountInput(
    value,
    locale === 'vi' ? ',' : '.',
    locale === 'vi' ? '.' : ','
  );
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, 2)) return null;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

export function resolveRenderUiBindingPath(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) {
    return value.replace(/^\//, '');
  }
  if (
    isRecord(value) &&
    typeof value.$bindState === 'string' &&
    value.$bindState.length > 0
  ) {
    return value.$bindState.replace(/^\//, '');
  }
  return null;
}

export function resolveRenderUiFieldKey(
  props: Readonly<Record<string, unknown>>,
  bindings: Readonly<Record<string, unknown>>,
  bindingKey: string
): string {
  const bound = resolveRenderUiBindingPath(bindings[bindingKey]);
  if (bound) return bound;
  if (typeof props.name === 'string' && props.name.trim().length > 0) {
    return props.name.trim();
  }
  if (typeof props.label === 'string' && props.label.trim().length > 0) {
    return props.label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_');
  }
  return 'field';
}

export function humanizeFieldKey(key: string): string {
  const withSpaces = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (withSpaces.length === 0) return key;
  return `${withSpaces[0]!.toUpperCase()}${withSpaces.slice(1)}`;
}

export function formatRenderUiValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'N/A';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'N/A';
    return value.map(formatRenderUiValue).join(', ');
  }
  if (isRecord(value)) return formatUnknownResultAsPlainText(value);
  return String(value);
}

const IGNORED_FORM_KEYS = new Set([
  'submitting',
  'success',
  'error',
  'message',
]);

export function buildFormSubmissionMessage(
  title: string | null,
  values: Readonly<Record<string, unknown>>,
  resolveFieldName?: (fieldKey: string, value: string) => string | null
): string {
  const header =
    title && title.trim().length > 0 ? title.trim() : 'Form Submission';
  const lines = Object.entries(values)
    .filter(([key]) => !key.startsWith('__') && !IGNORED_FORM_KEYS.has(key))
    .map(([key, val]) => {
      const formatted = formatRenderUiValue(val);
      const display = resolveFieldName?.(key, formatted) ?? formatted;
      return `**${humanizeFieldKey(key)}**: ${display}`;
    });
  const body =
    lines.length > 0
      ? lines.join('\n')
      : '**Details**: Submitted via generated form';
  return `### ${header}\n\n${body}`;
}

const ISO_DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Parses a date-time string into a strict ISO-8601 UTC string accepted by
 * `TimeTrackingRequestSchema` (`z.string().datetime()`). Rejects invalid
 * calendar dates (e.g. Feb 30) and non-datetime strings.
 */
export function parseRenderUiIsoDateTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = ISO_DATETIME_PATTERN.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  // Verify calendar date did not overflow (e.g. 2026-02-30).
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }

  const normalized = trimmed.replace(' ', 'T');
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export interface RenderUiFormMetadata {
  readonly initialValues: Readonly<Record<string, unknown>>;
  readonly visibleFieldKeys: readonly string[];
  readonly fileFieldKeys: readonly string[];
}

/**
 * Walks a `Form` subtree to collect initial visible field values (for
 * `Input`, `Textarea`, `Checkbox`, `CheckboxGroup`, `RadioGroup`, `Select`)
 * and all `FileAttachmentInput` field keys. File fields are never seeded from
 * model props or `submitParams`.
 */
export function collectRenderUiFormMetadata(
  spec: RenderUiSpec,
  formElementId: string
): RenderUiFormMetadata {
  const initialValues: Record<string, unknown> = {};
  const visibleFieldKeys = new Set<string>();
  const fileFieldKeys = new Set<string>();
  const visited = new Set<string>();

  function visit(elementId: string, depth: number) {
    if (depth > MAX_FORM_SCAN_DEPTH || visited.has(elementId)) return;
    const node = spec.elements[elementId];
    if (!node) return;
    visited.add(elementId);

    const { props, bindings } = node;
    switch (node.type) {
      case 'Input':
      case 'Textarea': {
        const key = resolveRenderUiFieldKey(props, bindings, 'value');
        visibleFieldKeys.add(key);
        initialValues[key] =
          props.value !== undefined && props.value !== null
            ? String(props.value)
            : '';
        break;
      }
      case 'Checkbox': {
        const key = resolveRenderUiFieldKey(props, bindings, 'checked');
        visibleFieldKeys.add(key);
        initialValues[key] = props.checked === true;
        break;
      }
      case 'CheckboxGroup': {
        const key = resolveRenderUiFieldKey(props, bindings, 'values');
        visibleFieldKeys.add(key);
        initialValues[key] = Array.isArray(props.values)
          ? props.values.map(String)
          : [];
        break;
      }
      case 'RadioGroup':
      case 'Select': {
        const key = resolveRenderUiFieldKey(props, bindings, 'value');
        visibleFieldKeys.add(key);
        initialValues[key] =
          props.value !== undefined && props.value !== null
            ? String(props.value)
            : '';
        break;
      }
      case 'FileAttachmentInput': {
        const key = resolveRenderUiFieldKey(props, bindings, 'value');
        fileFieldKeys.add(key);
        break;
      }
      default:
        break;
    }

    for (const childId of node.children) {
      visit(childId, depth + 1);
    }
  }

  visit(formElementId, 0);

  return {
    initialValues,
    visibleFieldKeys: Array.from(visibleFieldKeys),
    fileFieldKeys: Array.from(fileFieldKeys),
  };
}

export function collectRenderUiFilePaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

export function shouldUseTimeTrackingRequestAction(
  explicitAction: string | null,
  values: Readonly<Record<string, unknown>>,
  submitParams: Readonly<Record<string, unknown>>,
  pickedFileCount = 0
): boolean {
  if (explicitAction === 'create_time_tracking_request') return true;
  if (explicitAction !== null && explicitAction !== 'submit_form') return false;
  const merged = { ...submitParams, ...values };
  const hasTitle =
    typeof merged.title === 'string' && merged.title.trim().length > 0;
  return (
    merged.startTime !== undefined &&
    merged.startTime !== null &&
    merged.endTime !== undefined &&
    merged.endTime !== null &&
    (hasTitle ||
      pickedFileCount > 0 ||
      collectRenderUiFilePaths(merged.evidence).length > 0 ||
      collectRenderUiFilePaths(merged.attachments).length > 0)
  );
}

export function buildChangePreviewFields(
  entries: ReadonlyArray<readonly [string, unknown]>
): readonly AssistantChangePreviewField[] {
  const fields: AssistantChangePreviewField[] = [];
  for (const [key, val] of entries) {
    if (val === undefined || val === null || val === '') continue;
    if (Array.isArray(val) && val.length === 0) continue;
    fields.push({
      key,
      label: humanizeFieldKey(key),
      value: formatRenderUiValue(val),
    });
  }
  return fields;
}
