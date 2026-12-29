import { useDates } from '../../components/date-text';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { en } from '../texts/lumen-rows';
import { lumenQueries } from './lumen-calls';
import { LumenPage, Nothing } from './lumen-page';

/** A word this page doesn't know is said to be another change. */
export function whatWords(what: string): MessageKey {
  const key = `lumenRows.what.${what}`;
  return Object.hasOwn(en, key) ? (key as MessageKey) : 'lumenRows.what.other';
}

/** Settings, History. */
export default function History() {
  const { t } = useI18n();
  const dates = useDates();
  return (
    <LumenPage
      kind="history"
      query={lumenQueries.history}
      line={({ project }) =>
        t('lumenRows.history.line', { project: project.name })
      }
    >
      {({ events, hasMore }) => (
        <>
          <SettingsSection id="history-changes" title={t('lumenRows.changes')}>
            {events.length === 0 && (
              <Nothing>{t('lumenRows.noChanges')}</Nothing>
            )}
            {events.map(({ at, by, what, isDone }, index) => (
              <SettingsRow
                // Two changes can share every value, so the place counts too.
                key={`${at}-${index}`}
                label={t(whatWords(what))}
                hint={dates.full(at, 'minutes')}
              >
                <span className="text-muted-foreground text-sm">
                  {[
                    t(`lumenRows.by.${by}`),
                    isDone === false && t('lumenRows.notDone'),
                    isDone === null && t('lumenRows.notKnown'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </SettingsRow>
            ))}
          </SettingsSection>
          {hasMore && (
            <p className="settings-column-hint">{t('lumenRows.newest')}</p>
          )}
        </>
      )}
    </LumenPage>
  );
}
