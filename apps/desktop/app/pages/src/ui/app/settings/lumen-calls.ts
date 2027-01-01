import { queryOptions } from '@tanstack/react-query';
import type { MessageKey } from '../../i18n/en';
import { call } from '../../this-mac';
import { en } from '../texts/lumen-rows';

export type LumenProject = { id: string; name: string };
export type LumenProjects = {
  workspaces: {
    id: string;
    name: string;
    projects: (LumenProject & { isSample: boolean })[];
  }[];
  /** Null: the project that should open is gone. */
  opens: string | null;
  start: 'first' | 'last' | 'chosen';
  /** They can surely come back until then. Null: without an end. */
  deleted: (LumenProject & { workspace: string; until: number | null })[];
};
export type LumenDatasets = {
  project: LumenProject;
  datasets: {
    id: string;
    name: string;
    count: number;
    fields: { label: string; type: string }[];
  }[];
};
export const KEPT = [
  ...(['logs', 'usage', 'analytics', 'audit'] as const),
  ...(['versions', 'snapshots', 'chat', 'media'] as const),
];
export type LumenData = {
  project: LumenProject;
  backups: { createdAt: number; size: number }[];
  keeps: { what: (typeof KEPT)[number]; keep: number | 'forever' }[];
};
export type LumenHistory = {
  project: LumenProject;
  events: {
    at: number;
    by: 'user' | 'model' | 'import' | 'system';
    what: string;
    /** Null: it isn't known whether it worked. */
    isDone: boolean | null;
  }[];
  hasMore: boolean;
};
export const PROFILE_FIELDS = [
  ...(['name', 'role', 'about', 'goals'] as const),
  ...(['focus', 'people', 'preferences'] as const),
];
export type LumenProfile = {
  project: LumenProject;
  me: Record<(typeof PROFILE_FIELDS)[number], string | null>;
  complete: number;
};

type Answer<Value> = { value: Value } | { code: string };
export async function askLumen<Value>(
  name: string,
  values: object = {},
  /** A change may be made although its reply was lost. */
  onLostReply: 'failed' | 'unknown' = 'failed'
): Promise<Answer<Value>> {
  const answer = await call(name, values, onLostReply);
  return answer.ok
    ? (answer.value as Answer<Value>)
    : { code: answer.why === 'unknown' ? 'unknown' : 'failed' };
}

/** What a page couldn't be read for. */
export class NotRead extends Error {}

export const LUMEN_KEY = ['settings-mac', 'lumen'] as const;

/** Personal content: nothing of it stays in memory once no page shows it. */
const read = <Value>(name: string, page = name) =>
  queryOptions({
    queryKey: [...LUMEN_KEY, page],
    queryFn: async () => {
      const answer = await askLumen<Value>(`lumenSettings.${name}`);
      if ('code' in answer) throw new NotRead(answer.code);
      return answer.value;
    },
    gcTime: 0,
    retry: false,
    retryOnMount: false,
  });

export const lumenQueries = {
  projects: read<LumenProjects>('projects'),
  datasets: read<LumenDatasets>('datasets'),
  data: read<LumenData>('data'),
  // The same answer under a key of its own: a page that is left drops its own.
  backups: read<LumenData>('data', 'backups'),
  history: read<LumenHistory>('history'),
  profile: read<LumenProfile>('profile'),
};

/** The sentence for a failed read. */
export function readWords(code: string): MessageKey {
  const key = `lumenRows.code.${code}`;
  return Object.hasOwn(en, key) ? (key as MessageKey) : 'lumenRows.code.failed';
}
