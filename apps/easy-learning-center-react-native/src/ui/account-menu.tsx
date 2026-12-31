import Constants from 'expo-constants';
import { useCallback, useEffect, useState } from 'react';
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  Appbar,
  Button,
  Dialog,
  Divider,
  Icon,
  List,
  Portal,
  Text,
} from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Server } from '../data/parent-api';
import { useStrings } from '../l10n/context';
import { legalLinks, legalUrl } from './legal-links';
import { openLink } from './open-link';
import type { Preferences } from './preferences';
import { SwitchServerDialog } from './server-choice';
import { useBrandTheme } from './theme';

export function SettingsAction({
  onPress,
  color,
  disabled,
}: {
  onPress: () => void;
  color?: string;
  disabled?: boolean;
}) {
  const { t } = useStrings();
  // Paper swaps the colour of a disabled icon for one made for light pages, so
  // the icon brings its own. The function stays the same between renders:
  // Paper turns the icon whenever it gets a new one, here on every typed key.
  const gear = useCallback(
    ({ size }: { size: number }) => (
      <Icon source="settings" size={size} color={color} />
    ),
    [color]
  );
  return (
    <Appbar.Action
      testID="accountMenu"
      icon={color ? gear : 'settings'}
      style={disabled && styles.disabled}
      disabled={disabled}
      accessibilityLabel={t('settings')}
      onPress={onPress}
    />
  );
}

function Choice({
  testID,
  label,
  selected,
  onPress,
}: {
  testID: string;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors } = useBrandTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        {
          backgroundColor: selected
            ? colors.secondaryContainer
            : colors.surface,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <Text
        variant="labelLarge"
        // Larger text would break inside a word.
        maxFontSizeMultiplier={1.8}
        style={{
          textAlign: 'center',
          color: selected
            ? colors.onSecondaryContainer
            : colors.onSurfaceVariant,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function SettingsScreen(props: {
  preferences: Preferences;
  demo: boolean;
  account?: { email: string | null };
  onSignOut?: () => Promise<void>;
  onSignIn?: () => void;
  server?: Server;
  /** Only for an account that may choose. */
  onServer?: (server: Server) => void;
  onBack: () => void;
}) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const { left, right, bottom } = useSafeAreaInsets();
  const [confirming, setConfirming] = useState(false);
  const [switching, setSwitching] = useState<Server | null>(null);
  const { preferences, onBack } = props;
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (confirming) setConfirming(false);
      else if (switching) setSwitching(null);
      else onBack();
      return true;
    });
    return () => back.remove();
  }, [confirming, switching, onBack]);
  const config = Constants.expoConfig;
  const build =
    Platform.OS === 'ios'
      ? config?.ios?.buildNumber
      : config?.android?.versionCode;
  return (
    <View
      testID="settingsPage"
      style={[styles.fill, { backgroundColor: colors.background }]}
    >
      <Appbar.Header mode={Platform.OS === 'ios' ? 'center-aligned' : 'small'}>
        <Appbar.BackAction
          testID="settingsBack"
          accessibilityLabel={t('back')}
          onPress={onBack}
        />
        <Appbar.Content
          // The bar has a fixed height; larger text would be cut off.
          titleMaxFontSizeMultiplier={1.3}
          title={t('settings')}
        />
      </Appbar.Header>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          paddingLeft: left + 16,
          paddingRight: right + 16,
          paddingBottom: bottom + 24,
        }}
      >
        <View style={styles.column}>
          {(props.account || props.demo) && (
            <>
              <Text variant="titleSmall" style={{ color: colors.primary }}>
                {t('account')}
              </Text>
              <View style={[styles.card, { backgroundColor: colors.surface }]}>
                {props.account && (
                  <Text variant="bodyMedium" style={styles.account}>
                    {t('signedInAs', { email: props.account.email ?? '' })}
                  </Text>
                )}
                {props.demo && (
                  <Text
                    testID="demoNotice"
                    variant="bodyMedium"
                    style={[styles.account, { color: colors.onSurfaceVariant }]}
                  >
                    {t('demoNotice')}
                  </Text>
                )}
                {props.account ? (
                  <List.Item
                    testID="signOutItem"
                    title={t('signOut')}
                    titleStyle={{ color: colors.error }}
                    onPress={() => setConfirming(true)}
                    left={(p) => (
                      <List.Icon {...p} color={colors.error} icon="logout" />
                    )}
                  />
                ) : (
                  <List.Item
                    testID="demoSignIn"
                    title={t('signIn')}
                    onPress={props.onSignIn}
                    left={(p) => <List.Icon {...p} icon="login" />}
                  />
                )}
              </View>
            </>
          )}
          {props.onServer && (
            <>
              <Text variant="titleSmall" style={{ color: colors.primary }}>
                {t('server')}
              </Text>
              <View
                style={[styles.choices, { backgroundColor: colors.surface }]}
              >
                {(['production', 'staging'] as const).map((id) => (
                  <Choice
                    key={id}
                    testID={`server-${id}`}
                    selected={props.server === id}
                    label={t(id)}
                    onPress={() => {
                      if (props.server !== id) setSwitching(id);
                    }}
                  />
                ))}
              </View>
              <Text
                variant="bodySmall"
                style={{ color: colors.onSurfaceVariant }}
              >
                {t('stagingNote')}
              </Text>
            </>
          )}
          <Text variant="titleSmall" style={{ color: colors.primary }}>
            {t('language')}
          </Text>
          <View style={[styles.choices, { backgroundColor: colors.surface }]}>
            {(['en', 'vi'] as const).map((id) => (
              <Choice
                key={id}
                testID={`language-${id}`}
                selected={language === id}
                label={id === 'en' ? 'English' : 'Tiếng Việt'}
                onPress={() => preferences.onLanguage(id)}
              />
            ))}
          </View>
          <Text variant="titleSmall" style={{ color: colors.primary }}>
            {t('theme')}
          </Text>
          <View style={[styles.choices, { backgroundColor: colors.surface }]}>
            {(['system', 'light', 'dark'] as const).map((id) => (
              <Choice
                key={id}
                testID={`theme-${id}`}
                selected={preferences.theme === id}
                label={t(id)}
                onPress={() => preferences.onTheme(id)}
              />
            ))}
          </View>
          {preferences.saveFailed && (
            <Text accessibilityRole="alert" style={{ color: colors.error }}>
              {t('preferenceFailed')}
            </Text>
          )}
          <View
            style={[
              styles.card,
              styles.links,
              { backgroundColor: colors.surface },
            ]}
          >
            {legalLinks.map(({ id, label, path }, index) => (
              <View key={id}>
                {index > 0 && <Divider />}
                <List.Item
                  testID={`${id}Item`}
                  title={t(label)}
                  // One line would cut the name off at large text.
                  titleNumberOfLines={0}
                  onPress={() => {
                    const url = legalUrl(path, language);
                    void openLink(url, url);
                  }}
                  right={(p) => <List.Icon {...p} icon="open-in-new" />}
                />
              </View>
            ))}
          </View>
          <Text
            variant="bodySmall"
            style={[styles.version, { color: colors.onSurfaceVariant }]}
          >
            {t('versionBuild', {
              version: config?.version ?? '–',
              build: String(build ?? '–'),
            })}
          </Text>
        </View>
      </ScrollView>
      <SwitchServerDialog
        server={switching}
        onCancel={() => setSwitching(null)}
        onConfirm={() => switching && props.onServer?.(switching)}
      />
      <SignOutDialog
        visible={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void props.onSignOut?.();
        }}
      />
    </View>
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
  fill: { flex: 1 },
  disabled: { opacity: 0.38 },
  column: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingTop: 16,
    gap: 10,
  },
  card: { borderRadius: 16, overflow: 'hidden' },
  account: { paddingHorizontal: 16, paddingTop: 12 },
  choices: {
    flexDirection: 'row',
    borderRadius: 16,
    padding: 4,
    gap: 4,
    flexWrap: 'wrap',
  },
  choice: {
    minHeight: 44,
    justifyContent: 'center',
    padding: 4,
    flexGrow: 1,
    flexBasis: 80,
    borderRadius: 12,
  },
  links: { marginTop: 8 },
  version: { textAlign: 'center', paddingVertical: 6 },
  confirm: { paddingHorizontal: 16 },
});
