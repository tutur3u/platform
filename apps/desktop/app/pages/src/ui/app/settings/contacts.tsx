import { useI18n } from '../../i18n';
import { ChoiceRows } from '../choices/choice-rows';

/** Settings, Contacts: how the people kept on this Mac are sorted, and what the account has chosen. */
export default function ContactsSettings() {
  const { t } = useI18n();
  return (
    <ChoiceRows app="contacts">
      <p className="settings-column-hint">{t('contactsSettings.elsewhere')}</p>
    </ChoiceRows>
  );
}
