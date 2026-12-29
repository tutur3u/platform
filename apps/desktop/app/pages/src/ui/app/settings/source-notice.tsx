import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';

const VERSION = /^\d{1,9}(?:\.\d{1,9}){2}$/;

/** The source that belongs to exactly this version. Null: it can't be named. */
export const sourceAddress = (version: string | null): string | null =>
  version && VERSION.test(version)
    ? `https://tuturuuu.com/desktop/download/${version}/library-source.tar.gz`
    : null;

/** What the licences of the libraries ask the app to say, and to allow. */
export function SourceNotice({ version }: { version: string | null }) {
  const { t } = useI18n();
  const address = sourceAddress(version);
  return (
    <SettingsSection id="source" title={t('appAbout.source')}>
      <SettingsRow
        label={<span className="font-normal">{t('appAbout.sourceUses')}</span>}
        hint={
          <>
            <p>{t('appAbout.sourceMay')}</p>
            {address && (
              <a
                href={address}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block rounded-sm underline underline-offset-4 hover:text-foreground"
              >
                {t('appAbout.sourceOpen')}
              </a>
            )}
          </>
        }
      >
        {null}
      </SettingsRow>
    </SettingsSection>
  );
}
