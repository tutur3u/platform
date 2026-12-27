import type { BuiltinChoice, BuiltinKey } from './builtin';

export const STUDIO_LIMITS = { title: 80, memory: 1200, skill: 2000, entries: 64, recall: 6, summary: 240, records: 200 };
export const TOOLS = ['duplicates', 'completeness'] as const;
export type Tool = typeof TOOLS[number];
export type Kind = 'memory' | 'skill';
export type StudioSource = 'user' | 'mcp';

export interface Entry {
  id: string;
  kind: Kind;
  title: string;
  body: string;
  origin: StudioSource | 'unknown';
  editedBy: StudioSource | null;
  createdAt: number;
  updatedAt: number;
}

export interface Library {
  revision: string;
  enabled: Record<Tool, boolean>;
  entries: Entry[];
  /** The built-in skills the person turned off. */
  builtinOff: BuiltinKey[];
}

export type Choice = Pick<Entry, 'id' | 'kind' | 'title' | 'updatedAt'> & {
  preview: string; selected: boolean;
  /** Set on a skill that comes with the app. The page has its name and words. */
  builtin?: BuiltinChoice;
};
export interface ChatChoices {
  revision: string;
  chatRevision: string;
  entries: Choice[];
}

export type Report = { scanned: number; limited: boolean } & (
  | { tool: 'duplicates'; groups: { title: string; count: number }[] }
  | { tool: 'completeness'; gaps: { key: string; field: string; missing: number }[] }
);

/** The picker, library and generation all display or send the same extract. */
export function compact(text: string) {
  const line = text.replace(/\s+/gu, ' ').trim();
  if (line.length <= STUDIO_LIMITS.summary) return line;
  const start = line.slice(0, STUDIO_LIMITS.summary - 1).replace(/[\uD800-\uDBFF]$/, '');
  const boundary = start.lastIndexOf(' ');
  return (boundary > start.length * 0.75 ? start.slice(0, boundary) : start) + '…';
}
