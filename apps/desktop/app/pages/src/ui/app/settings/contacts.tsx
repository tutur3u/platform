import { useI18n } from '../../i18n';
import { ChoiceRows } from '../choices/choice-rows';

/** What the account has chosen for Contacts. People kept on this Mac have nothing to set. */
export default function ContactsSettings() {
  const { t } = useI18n();
  return (
    <ChoiceRows app="contacts">
      <p className="settings-column-hint">{t('contactsSettings.elsewhere')}</p>
    </ChoiceRows>
  );
}
