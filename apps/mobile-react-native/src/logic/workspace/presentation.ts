// Mirrors apps/mobile/lib/features/workspace/workspace_presentation.dart, widgets/workspace_avatar.dart, and data/repositories/workspace_repository.dart

import {
  asNullableString,
  expectRecord,
  requireStringField,
} from '../shared/json';
import { parseTimestampStrict } from '../shared/timestamp';
import { resolveAbsoluteHttpUrl } from '../shared/url';
import {
  isSystemWorkspace,
  normalizeWorkspaceTier,
  type Workspace,
} from './types';

export type WorkspaceLabelKey =
  | 'workspacePersonalBadge'
  | 'workspaceSystemBadge'
  | 'workspacePickerTitle';

export type WorkspaceDisplayLabel =
  | { readonly kind: 'key'; readonly key: WorkspaceLabelKey }
  | { readonly kind: 'text'; readonly text: string };

export type WorkspaceAvatarSource =
  | { readonly kind: 'systemLogo' }
  | { readonly kind: 'network'; readonly url: string }
  | { readonly kind: 'initials'; readonly initials: string };

export interface WorkspaceSections {
  readonly personal: readonly Workspace[];
  readonly system: readonly Workspace[];
  readonly team: readonly Workspace[];
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

const COMBINING_MARK_RE = /^\p{M}$/u;

/** Extracts the leading grapheme cluster of `word` without splitting combining marks or surrogate pairs. */
function firstGrapheme(word: string): string {
  const normalized = word.normalize('NFC');
  if (normalized.length === 0) return '';

  const maybeSegmenter = (
    Intl as unknown as {
      readonly Segmenter?: new (
        locales?: string | readonly string[],
        options?: { readonly granularity?: 'grapheme' | 'word' | 'sentence' }
      ) => {
        segment(input: string): Iterable<{ readonly segment: string }>;
      };
    }
  ).Segmenter;

  if (typeof maybeSegmenter === 'function') {
    const segmenter = new maybeSegmenter(undefined, {
      granularity: 'grapheme',
    });
    for (const part of segmenter.segment(normalized)) {
      return part.segment;
    }
  }

  const chars = Array.from(normalized);
  const first = chars[0];
  if (first === undefined) return '';
  let cluster = first;
  for (let i = 1; i < chars.length; i += 1) {
    const next = chars[i];
    if (next !== undefined && COMBINING_MARK_RE.test(next)) {
      cluster += next;
    } else {
      break;
    }
  }
  return cluster;
}

export function humanizeWorkspaceLabel(value: string): string {
  if (value.length === 0 || value.toUpperCase() !== value) {
    return value;
  }
  return value
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map((part) => {
      const chars = Array.from(part);
      const head = chars[0];
      if (head === undefined) return '';
      return `${head.toUpperCase()}${chars.slice(1).join('')}`;
    })
    .join(' ');
}

export function getWorkspaceDisplayLabel(
  workspace: Workspace | null
): WorkspaceDisplayLabel {
  if (workspace === null) {
    return { kind: 'key', key: 'workspacePickerTitle' };
  }
  if (workspace.personal) {
    return { kind: 'key', key: 'workspacePersonalBadge' };
  }
  const rawName = workspace.name?.trim();
  if (rawName !== undefined && rawName.length > 0) {
    return { kind: 'text', text: humanizeWorkspaceLabel(rawName) };
  }
  if (isSystemWorkspace(workspace)) {
    return { kind: 'key', key: 'workspaceSystemBadge' };
  }
  return { kind: 'text', text: humanizeWorkspaceLabel(workspace.id) };
}

export function getWorkspacePickerLabel(
  workspace: Workspace
): WorkspaceDisplayLabel {
  const rawName = workspace.name?.trim();
  if (rawName !== undefined && rawName.length > 0) {
    return { kind: 'text', text: humanizeWorkspaceLabel(rawName) };
  }
  return getWorkspaceDisplayLabel(workspace);
}

export function workspaceInitials(label: string): string {
  const words = label
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(0, 2);

  let initials = '';
  for (const word of words) {
    const grapheme = firstGrapheme(word);
    if (grapheme.length > 0) {
      initials += grapheme;
    }
  }
  return initials.length === 0 ? 'W' : initials.toUpperCase();
}

// Only absolute http(s) URLs with a non-empty host are accepted; storage paths are never constructed client-side.
export function resolveWorkspaceAvatarUrl(
  value: string | null | undefined
): string | null {
  return resolveAbsoluteHttpUrl(value);
}

export function resolveWorkspaceAvatarSource(
  workspace: Workspace,
  resolvedPickerLabel: string
): WorkspaceAvatarSource {
  if (isSystemWorkspace(workspace)) {
    return { kind: 'systemLogo' };
  }
  const validUrl = resolveWorkspaceAvatarUrl(workspace.avatarUrl);
  if (validUrl !== null) {
    return { kind: 'network', url: validUrl };
  }
  return { kind: 'initials', initials: workspaceInitials(resolvedPickerLabel) };
}

export function splitWorkspaceSections(
  workspaces: readonly Workspace[],
  sortByName = true
): WorkspaceSections {
  const personal: Workspace[] = [];
  const system: Workspace[] = [];
  const team: Workspace[] = [];

  for (const workspace of workspaces) {
    if (isSystemWorkspace(workspace)) {
      system.push(workspace);
      continue;
    }
    if (workspace.personal) {
      personal.push(workspace);
      continue;
    }
    team.push(workspace);
  }

  const compareWorkspaces = (a: Workspace, b: Workspace): number => {
    const aTrimmed = a.name?.trim();
    const bTrimmed = b.name?.trim();
    const aName =
      aTrimmed !== undefined && aTrimmed.length > 0 ? aTrimmed : a.id;
    const bName =
      bTrimmed !== undefined && bTrimmed.length > 0 ? bTrimmed : b.id;
    return compareCodeUnits(aName.toLowerCase(), bName.toLowerCase());
  };

  if (sortByName) {
    personal.sort(compareWorkspaces);
    system.sort(compareWorkspaces);
    team.sort(compareWorkspaces);
  }

  return { personal, system, team };
}

export function parseWorkspace(raw: unknown): Workspace {
  const obj = expectRecord(raw, 'Workspace.fromJson');
  const id = requireStringField(obj, 'id', 'Workspace.fromJson');
  const createdAt = parseTimestampStrict(
    obj['created_at'],
    'Workspace.fromJson.created_at'
  );

  return {
    id,
    name: asNullableString(obj['name']),
    avatarUrl: resolveWorkspaceAvatarUrl(asNullableString(obj['avatar_url'])),
    personal: obj['personal'] === true,
    deleted: obj['deleted'] === true,
    tier:
      obj['tier'] === null || obj['tier'] === undefined
        ? 'FREE'
        : normalizeWorkspaceTier(asNullableString(obj['tier'])),
    createdAt,
  };
}
