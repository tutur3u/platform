type MindRouteInput = {
  basePath?: string;
  mindPrefix?: string;
  workspaceSlug: string;
};

type MindBoardRouteInput = MindRouteInput & {
  boardId: string;
};

const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/u;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;

function stripTrailingSlashes(value: string) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function normalizeMindPrefix(prefix?: string) {
  if (!prefix) return '';
  const trimmed = prefix.trim();
  if (!trimmed) return '';
  if (
    CONTROL_CHAR_RE.test(trimmed) ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    SCHEME_PREFIX_RE.test(trimmed)
  ) {
    throw new Error('Invalid Mind route prefix');
  }
  const withoutTrailing = stripTrailingSlashes(trimmed);
  if (!withoutTrailing) return '';
  if (withoutTrailing.startsWith('//') || withoutTrailing.includes('//')) {
    throw new Error('Invalid Mind route prefix');
  }
  const withLeadingSlash = withoutTrailing.startsWith('/')
    ? withoutTrailing
    : `/${withoutTrailing}`;
  const segments = withLeadingSlash.slice(1).split('/');
  for (const segment of segments) {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error('Invalid Mind route prefix');
    }
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
    ) {
      throw new Error('Invalid Mind route prefix');
    }
  }
  return withLeadingSlash;
}

function encodeMindSegment(value: string, label: string) {
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    CONTROL_CHAR_RE.test(trimmed) ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#')
  ) {
    throw new Error(`Invalid Mind ${label} segment`);
  }
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    throw new Error(`Invalid Mind ${label} segment`);
  }
  if (
    decoded === '.' ||
    decoded === '..' ||
    decoded.includes('/') ||
    decoded.includes('\\')
  ) {
    throw new Error(`Invalid Mind ${label} segment`);
  }
  return encodeURIComponent(trimmed);
}

export function buildMindWorkspaceHref({
  basePath,
  mindPrefix,
  workspaceSlug,
}: MindRouteInput) {
  return `${normalizeMindPrefix(basePath)}/${encodeMindSegment(
    workspaceSlug,
    'workspace'
  )}${normalizeMindPrefix(mindPrefix)}`;
}

export function buildMindBoardHref({
  basePath,
  boardId,
  mindPrefix,
  workspaceSlug,
}: MindBoardRouteInput) {
  return `${buildMindWorkspaceHref({
    basePath,
    mindPrefix,
    workspaceSlug,
  })}/boards/${encodeMindSegment(boardId, 'board')}`;
}

export function getSelectedMindBoardId(pathname: string) {
  const match = pathname.match(/\/boards\/([^/]+)/u);
  return match?.[1] ?? null;
}
