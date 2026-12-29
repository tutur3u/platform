import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { lumenQueries, PROFILE_FIELDS } from './lumen-calls';
import { LumenPage } from './lumen-page';

/** Settings, My profile. */
export default function Profile() {
  const { t } = useI18n();
  return (
    <LumenPage
      kind="profile"
      query={lumenQueries.profile}
      line={({ project }) =>
        t('lumenRows.profile.line', { project: project.name })
      }
    >
      {({ me, complete }) => (
        <SettingsSection
          id="profile-me"
          title={t('place.profile')}
          description={t('lumenRows.complete', { n: complete })}
        >
          {PROFILE_FIELDS.map((field) => (
            <SettingsRow key={field} wide label={t(`lumenRows.me.${field}`)}>
              <p
                className={`whitespace-pre-wrap text-sm wrap-anywhere ${me[field] ? '' : 'text-muted-foreground'}`}
              >
                {me[field] || t('lumenRows.me.empty')}
              </p>
            </SettingsRow>
          ))}
        </SettingsSection>
      )}
    </LumenPage>
  );
}
