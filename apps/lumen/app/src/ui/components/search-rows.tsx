import { useI18n } from '../i18n';
import type { SearchRow } from '../lib/step-rows';
import { StepMark } from './step-rows';
import './search-rows.css';

/** What is searched for right now, one quiet row each. A row stays where it is and only gets its number. */
export function SearchRows({ rows }: { rows: readonly SearchRow[] }) {
  const { t, language } = useI18n();
  if (!rows.length) return null;
  const count = new Intl.NumberFormat(language);
  return (
    <ul className="search-rows" aria-label={t('search.list')}>
      {rows.map(({ key, icon, state, text, words, n, of, different, child, note, web }) => (
        <li key={key} data-state={state} data-child={child} data-note={note || web}>
          <StepMark icon={state === 'failed' ? 'words' : icon} state={state === 'failed' ? 'done' : state} />
          <span className="search-words">{web ? t(text, { words: words ?? '' }) : words ? `“${words}”` : t(text, { n: count.format(of ?? 0) })}</span>
          {!note && !web && <span className="search-found">
            {state === 'running' ? <span className="search-wait"><span className="sr-only">{t('search.running')}</span></span>
              : state === 'failed' ? t('search.failed')
                : n !== undefined && <span className="search-count">{n ? t(n === 1 ? 'search.one' : different ? 'search.different' : 'search.found', { n: count.format(n) }) : t('search.none')}</span>}
          </span>}
        </li>
      ))}
    </ul>
  );
}
