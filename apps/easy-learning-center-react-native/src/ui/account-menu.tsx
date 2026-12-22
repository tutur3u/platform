import { useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import {
  Appbar,
  Button,
  Dialog,
  Divider,
  Menu,
  Portal,
  Text,
} from 'react-native-paper';
import { useStrings } from '../l10n/context';
import type { Language } from '../l10n/strings';

const languageNames: Record<Language, string> = {
  en: 'English',
  vi: 'Tiếng Việt',
};

export function AccountMenu(props: {
  email: string | null;
  onLanguage: (language: Language) => void;
  onSignOut: () => void;
}) {
  const { t } = useStrings();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Menu
      visible={open}
      onDismiss={close}
      anchorPosition="bottom"
      overlayAccessibilityLabel={t('close')}
      anchor={
        <Appbar.Action
          testID="accountMenu"
          icon={Platform.OS === 'ios' ? 'more-horiz' : 'more-vert'}
          accessibilityLabel={t('showMenu')}
          onPress={() => setOpen(true)}
        />
      }
    >
      <Text variant="bodyMedium" style={styles.account}>
        {t('signedInAs', { email: props.email ?? '' })}
      </Text>
      <Divider />
      {(Object.keys(languageNames) as Language[]).map((language) => (
        <Menu.Item
          key={language}
          testID={`language-${language}`}
          title={languageNames[language]}
          onPress={() => {
            close();
            props.onLanguage(language);
          }}
        />
      ))}
      <Divider />
      <Menu.Item
        testID="signOutItem"
        title={t('signOut')}
        onPress={() => {
          close();
          props.onSignOut();
        }}
      />
    </Menu>
  );
}

export function SignOutDialog(props: {
  visible: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useStrings();
  return (
    <Portal>
      <Dialog visible={props.visible} onDismiss={props.onCancel}>
        <Dialog.Title>{t('signOut')}</Dialog.Title>
        <Dialog.Content>
          <Text variant="bodyMedium">{t('signOutConfirm')}</Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button testID="cancelSignOut" onPress={props.onCancel}>
            {t('cancel')}
          </Button>
          <Button
            testID="confirmSignOut"
            mode="contained"
            contentStyle={styles.confirm}
            onPress={props.onConfirm}
          >
            {t('signOut')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  account: {
    maxWidth: 280,
    paddingHorizontal: 12,
    paddingVertical: 12,
    opacity: 0.6,
  },
  confirm: { paddingHorizontal: 16 },
});
