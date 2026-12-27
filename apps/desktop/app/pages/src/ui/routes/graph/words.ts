import { ApiError } from '../../api';
import { en, type GraphWord, vi } from '../../app/texts/graph';
import { useI18n } from '../../i18n';

const CODES: readonly GraphWord[] = [
  'offline',
  'locked',
  'workspace_deleted',
  'project_database_unavailable',
  'other_version',
  'busy',
  'timeout',
  'not_found',
  'history_snapshot_missing',
];

/** Which words fit an error. A code that nobody has words for is a plain failure. */
export const wordFor = (error: unknown): GraphWord => {
  const code = error instanceof ApiError ? error.code : '';
  // The engine's own word for a project that goes away during a read.
  if (code === 'workspace_missing') return 'workspace_deleted';
  return CODES.find((known) => known === code) ?? 'failed';
};

const GONE: readonly GraphWord[] = [
  'workspace_deleted',
  'project_database_unavailable',
];
/** The project can't be read any more, so nothing that was read from it may stay in sight. */
export const isGone = (error: unknown): boolean =>
  error !== null && GONE.includes(wordFor(error));

export function useWords() {
  const { language } = useI18n();
  const words = language === 'vi' ? vi : en;
  return (word: GraphWord) => words[word];
}
