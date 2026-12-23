import { useEffect, useState } from 'react';
import { BackHandler, Platform, StyleSheet } from 'react-native';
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
import { legalLinks, legalUrl } from './legal-links';
import { openLink } from './open-link';

const languageNames: Record<Language, string> = {
  en: 'English',
  vi: 'Tiếng Việt',
};

export function AccountMenu(props: {
  email: string | null;
  onLanguage: (language: Language) => void;
  onSignOut: () => void;
}) {
  const { t, language: current } = useStrings();
  const [open, setOpen] = useState(false);
  const [openings, setOpenings] = useState(0);
  const close = () => setOpen(false);
  // Paper's own handler closes the menu but does not report the press as
  // handled, so Android would leave the app as well.
  useEffect(() => {
    if (!open) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpen(false);
      return true;
    });
    return () => back.remove();
  }, [open]);
  return (
    // Paper unmounts a menu when its closing animation ends, even if it has been
    // opened again since, so each opening gets a menu of its own.
    <Menu
      key={openings}
      visible={open}
      onDismiss={close}
      anchorPosition="bottom"
      overlayAccessibilityLabel={t('close')}
      anchor={
        <Appbar.Action
          testID="accountMenu"
          icon={Platform.OS === 'ios' ? 'more-horiz' : 'more-vert'}
          accessibilityLabel={t('showMenu')}
          onPress={() => {
            setOpenings((count) => count + 1);
            setOpen(true);
          }}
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
      {legalLinks.map(({ id, label, path }) => (
        <Menu.Item
          key={id}
          testID={`${id}Item`}
          title={t(label)}
          onPress={() => {
            close();
            const url = legalUrl(path, current);
            void openLink(url, url);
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
