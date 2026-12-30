import { parseTimestamp } from '../../logic/shared/timestamp';
import { parseHttpUrl } from '../../logic/shared/url';
import { parseDateKey } from '../../logic/shared/zonedTime';
import type { ReleaseNoteEntry, ReleaseNoteLink } from './partsTypes';

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidReleaseDate(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return false;
  if (DATE_ONLY_RE.test(trimmed)) {
    return parseDateKey(trimmed) !== null;
  }
  return parseTimestamp(trimmed) !== null;
}

const BOOKKEEPING_PATTERNS: readonly RegExp[] = [
  /^merge (?:remote-tracking )?(?:branch(?:es)?|tag|commit) ['"][^'"\n]+['"](?: (?:and ['"][^'"\n]+['"]|of \S+|into (?:['"][^'"\n]+['"]|\S+)))*$/i,
  /^merge pull request #\d+ from \S+$/i,
  /^merge (?:current |latest )?(?:main|production|origin\/(?:main|production|release-please--branches--\S+))(?: (?:into|to) (?:main|production))?$/i,
  /^(?:sync|synchronize) (?:current |latest )?(?:main|production)(?: (?:to|into|with|from) (?:main|production))$/i,
  /^address review and integrate current main$/i,
];

const RELEASE_HEADING_RE = /^## \[([^\]]+)\].*?\((\d{4}-\d{2}-\d{2})\)\s*$/;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g;
const TRAILING_REF_RE = /\s*\((?:#?\d+|[a-f0-9]{7,})\)/g;
const BOLD_SCOPE_RE = /^\*\*[^*]+:\*\*\s*/;

export function isBookkeepingReleaseNote(subject: string): boolean {
  const description = subject
    .replace(/^\w+(?:\([^)]*\))?!?:\s*/, '')
    .replace(/^\*\*[^*]+:\*\*\s*/, '')
    .replace(/\s*\(#\d+\)$/, '')
    .replace(
      /\s*\(\[[^\]]+\]\(https:\/\/github\.com\/tutur3u\/platform\/(?:commit|issues|pull)\/[^)]+\)\)/g,
      ''
    )
    .trim();
  return BOOKKEEPING_PATTERNS.some((pattern) => pattern.test(description));
}

export function validateHttpsReleaseUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.href;
}

export function filterSafeReleaseLinks(
  links: readonly ReleaseNoteLink[] | undefined
): readonly ReleaseNoteLink[] {
  if (!links || links.length === 0) return [];
  const safe: ReleaseNoteLink[] = [];
  for (const link of links) {
    const label = link.label.trim();
    const checked = validateHttpsReleaseUrl(link.url);
    if (label.length > 0 && checked !== null) {
      safe.push({ label, url: checked });
    }
  }
  return safe;
}

function compareSemverDesc(leftVersion: string, rightVersion: string): number {
  const left = leftVersion.split('.').map((part) => Number.parseInt(part, 10));
  const right = rightVersion
    .split('.')
    .map((part) => Number.parseInt(part, 10));
  for (let i = 0; i < 3; i += 1) {
    const l = Number.isFinite(left[i]) ? left[i]! : 0;
    const r = Number.isFinite(right[i]) ? right[i]! : 0;
    if (r !== l) return r - l;
  }
  return 0;
}

export function parseReleaseNotesMarkdown(
  markdown: string
): readonly ReleaseNoteEntry[] {
  const releases: ReleaseNoteEntry[] = [];
  let version: string | null = null;
  let date: string | null = null;
  let changes: string[] = [];

  const finish = () => {
    if (version !== null && date !== null) {
      releases.push({ version, date, changes: [...changes] });
    }
  };

  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.trim();
    const match = RELEASE_HEADING_RE.exec(line);
    if (match) {
      finish();
      version = match[1] ?? null;
      date = match[2] ?? null;
      changes = [];
      continue;
    }
    if (version === null || !line.startsWith('* ')) continue;
    const description = line
      .slice(2)
      .replace(MARKDOWN_LINK_RE, '$1')
      .replace(TRAILING_REF_RE, '')
      .replace(BOLD_SCOPE_RE, '')
      .trim();
    if (
      description.length > 0 &&
      !isBookkeepingReleaseNote(description) &&
      !changes.includes(description)
    ) {
      changes.push(description);
    }
  }
  finish();
  return releases;
}

export interface PatchHistoryRelease {
  readonly version: string;
  readonly date: string;
  readonly changes: readonly string[];
}

export function combineReleaseNotes(
  markdown: string,
  patchReleases: readonly PatchHistoryRelease[]
): readonly ReleaseNoteEntry[] {
  const published = parseReleaseNotesMarkdown(markdown);
  const byVersion = new Map<string, ReleaseNoteEntry>();
  for (const entry of published) {
    byVersion.set(entry.version, entry);
  }

  for (const item of patchReleases) {
    if (!item.version || !item.date || !isValidReleaseDate(item.date)) {
      continue;
    }
    const existing = byVersion.get(item.version);
    const merged = new Set<string>(existing?.changes ?? []);
    for (const change of item.changes) {
      const trimmed = change.trim();
      if (trimmed.length > 0 && !isBookkeepingReleaseNote(trimmed)) {
        merged.add(trimmed);
      }
    }
    byVersion.set(item.version, {
      version: item.version,
      date: existing?.date ?? item.date,
      changes: Array.from(merged),
    });
  }

  return Array.from(byVersion.keys())
    .sort(compareSemverDesc)
    .map((key) => byVersion.get(key)!);
}
