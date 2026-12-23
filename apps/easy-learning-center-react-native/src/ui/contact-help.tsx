import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useStrings } from '../l10n/context';
import type { StringKey } from '../l10n/strings';
import { openLink } from './open-link';
import { TextButton } from './text-button';

/** EASY Learning Center's public contacts, the same in both languages. */
export const centerContact = {
  email: 'easycenter24ts@gmail.com',
  phone: '0977183161',
  phoneUrl: 'tel:+84977183161',
} as const;

/**
 * How to reach the center, for a parent whose email it has not registered. The
 * prompt asks, because the platform never says whether an email has an account.
 */
export function ContactHelp({ prompt }: { prompt: StringKey }) {
  const { t } = useStrings();
  const { email, phone, phoneUrl } = centerContact;
  return (
    <View style={styles.box}>
      <Text variant="bodyMedium" style={styles.text}>
        {t(prompt)}
      </Text>
      <TextButton
        testID="contactEmail"
        role="link"
        label={email}
        onPress={() => void openLink(`mailto:${email}`, email)}
      />
      <TextButton
        testID="contactPhone"
        role="link"
        label={phone}
        onPress={() => void openLink(phoneUrl, phone)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 16 },
  text: { textAlign: 'center' },
});
