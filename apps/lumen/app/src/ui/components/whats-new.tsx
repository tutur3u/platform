import { Link } from '@tanstack/react-router';
import { ChevronRight } from '@tuturuuu/icons/lucide';
import { useI18n } from '../i18n';
import { type Version, VERSIONS } from '../lib/versions';
import { More } from './setting-parts';
import { SettingsSection } from './settings-section';

/** What the installed version brought, with the versions before it folded below. */
export function WhatsNew({ version }: { version: string }) {
  const { t, language } = useI18n();
  const installed = VERSIONS.find((item) => item.version === version);
  return (
    <SettingsSection id="changes" title={installed ? t('about.new', { version }) : t('changes.title')} description={installed?.[language]}>
      {installed && <Notes of={installed} />}
      <More label={t('changes.earlier')}>
        {VERSIONS.filter((item) => item !== installed).map((item) => (
          <section key={item.version} className="pt-3">
            <h4 className="px-4 font-medium text-sm md:px-5">{item.version} · {item[language]}</h4>
            <Notes of={item} />
          </section>
        ))}
      </More>
    </SettingsSection>
  );
}

function Notes({ of: { notes } }: { of: Version }) {
  const { language } = useI18n();
  return (
    <ul className="px-4 py-2 text-sm leading-relaxed md:px-5">
      {notes.map((note) => (
        <li key={note.en}>
          {note.to ? (
            <Link to={note.to} className="-mx-2 flex items-center justify-between gap-4 rounded-md px-2 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <span className="max-w-3xl flex-1">{note[language]}</span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          ) : <p className="max-w-3xl py-2">{note[language]}</p>}
        </li>
      ))}
    </ul>
  );
}
