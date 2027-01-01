import { StatusBar } from 'expo-status-bar';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Platform,
  type TextInput as NativeTextInput,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Button, HelperText, Text, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AuthService } from '../auth/auth-service';
import {
  type SecurityChallenge,
  TurnstileChallenge,
} from '../auth/security-check';
import { useStrings } from '../l10n/context';
import type { StringKey } from '../l10n/strings';
import type { SignOutProblem } from '../state/app-session';
import { SettingsAction, SettingsScreen } from './account-menu';
import { Wordmark } from './brand';
import { ContactHelp } from './contact-help';
import { legalLinks, legalUrl } from './legal-links';
import { Notice, useAnnouncement } from './notice';
import { openLink } from './open-link';
import type { Preferences } from './preferences';
import { SampleButton } from './sample-button';
import { SecurityCheckHost } from './security-check-host';
import { TextButton } from './text-button';
import { useBrandTheme } from './theme';
import { type LoginMode, useLogin } from './use-login';

const submitLabel: Record<LoginMode, StringKey> = {
  password: 'signIn',
  otpEmail: 'sendCode',
  otpCode: 'verifyCode',
  mfaCode: 'mfaVerify',
};

const switchLabel: Record<Exclude<LoginMode, 'mfaCode'>, StringKey> = {
  password: 'useCodeInstead',
  otpEmail: 'usePasswordInstead',
  otpCode: 'changeEmail',
};

export function LoginScreen(props: {
  auth: AuthService;
  challenge: SecurityChallenge;
  /** Required configuration this build is missing. */
  missingConfig: string[];
  signOutProblem: SignOutProblem | null;
  preferences: Preferences;
  /** Only in the staff app. Offered while no sign-in is running. */
  onOpenSample?: () => void;
}) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const login = useLogin(props.auth, props.challenge);
  const { mode, busy, checking, error } = login;
  const [settings, setSettings] = useState(false);
  const misconfigured = props.missingConfig.length > 0;
  const locked = misconfigured || busy;
  // Shown for every address, before and after sending: the server never says
  // which ones are registered.
  const needsContact =
    mode === 'otpEmail' ||
    mode === 'otpCode' ||
    (mode === 'password' && error?.refused === true);
  useAnnouncement(checking ? t('securityChecking') : null);
  const { invalid } = login;
  useEffect(() => {
    // A new object per submit, so a repeated mistake is spoken again. Android
    // reads the fields' live regions.
    const [first] = Object.values(invalid);
    if (first && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(t(first));
    }
  }, [invalid, t]);

  // What is typed so far stays, because this page keeps its state.
  if (settings)
    return (
      <SettingsScreen
        preferences={props.preferences}
        demo={false}
        onBack={() => setSettings(false)}
      />
    );
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: colors.hero }]}>
      <StatusBar style="light" />
      <View style={styles.toolbar}>
        {props.onOpenSample && (mode === 'password' || mode === 'otpEmail') ? (
          <SampleButton disabled={busy} onPress={props.onOpenSample} />
        ) : null}
        <SettingsAction
          color={colors.onHero}
          disabled={busy}
          onPress={() => setSettings(true)}
        />
      </View>
      <KeyboardAvoidingView
        style={styles.fill}
        // Android draws edge to edge, so its window does not resize either.
        behavior="padding"
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.form}>
            <View style={styles.brand}>
              <Wordmark height={64} color={colors.onHero} />
            </View>
            <View style={[styles.card, { backgroundColor: colors.surface }]}>
              <Text
                variant="titleLarge"
                accessibilityRole="header"
                style={[styles.title, { color: colors.primary }]}
              >
                {t('signIn')}
              </Text>
              {misconfigured ? (
                <Notice
                  text={t('configMissing', {
                    names: props.missingConfig.join(', '),
                  })}
                />
              ) : null}
              {props.signOutProblem && !error ? (
                <View style={styles.notice}>
                  <Notice text={t(props.signOutProblem)} />
                </View>
              ) : null}
              <LoginFields
                login={login}
                locked={locked}
                pendingEmail={props.auth.pendingSecondFactorEmail}
              />
              {error ? (
                <View style={styles.error}>
                  <Notice text={t(error.key, error.args)} />
                </View>
              ) : null}
              <Button
                testID="submitButton"
                // The label has one line. The longest one still fits a narrow
                // phone at the largest text size.
                maxFontSizeMultiplier={1.5}
                labelStyle={styles.submitLabel}
                mode="contained"
                buttonColor={colors.accent}
                textColor={colors.onAccent}
                disabled={locked}
                loading={busy}
                onPress={() => void login.submit()}
                style={styles.submit}
                contentStyle={styles.submitContent}
              >
                {t(submitLabel[mode])}
              </Button>
              {checking ? (
                <View style={styles.secondary}>
                  <Text
                    accessibilityLiveRegion="polite"
                    style={styles.checkingText}
                  >
                    {t('securityChecking')}
                  </Text>
                  <Button testID="cancelCheck" onPress={login.cancelCheck}>
                    {t('cancel')}
                  </Button>
                </View>
              ) : mode === 'mfaCode' ? (
                <TextButton
                  testID="mfaCancel"
                  disabled={busy}
                  onPress={() => void login.cancelSecondFactor()}
                  label={t('mfaCancel')}
                />
              ) : login.canSwitchMode ? (
                <TextButton
                  testID="switchMode"
                  disabled={locked}
                  onPress={() =>
                    login.switchMode(
                      mode === 'otpEmail' ? 'password' : 'otpEmail'
                    )
                  }
                  label={t(switchLabel[mode])}
                />
              ) : null}
              {needsContact ? (
                <ContactHelp
                  prompt={mode === 'otpCode' ? 'codeMissing' : 'contactHelp'}
                />
              ) : null}
            </View>
            <View style={styles.legal}>
              {legalLinks.map(({ id, label, path }) => {
                const url = legalUrl(path, language);
                return (
                  <TextButton
                    key={id}
                    testID={`${id}Link`}
                    role="link"
                    small
                    color={colors.onHero}
                    label={t(label)}
                    onPress={() => void openLink(url, url)}
                  />
                );
              })}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {props.challenge instanceof TurnstileChallenge ? (
        <SecurityCheckHost challenge={props.challenge} />
      ) : null}
    </SafeAreaView>
  );
}

function LoginFields(props: {
  login: ReturnType<typeof useLogin>;
  locked: boolean;
  pendingEmail: string | null;
}) {
  const { t } = useStrings();
  const { login, locked } = props;
  const passwordField = useRef<NativeTextInput>(null);

  if (login.mode === 'mfaCode' || login.mode === 'otpCode') {
    const mfa = login.mode === 'mfaCode';
    return (
      <View>
        {mfa ? (
          <Text
            variant="titleMedium"
            accessibilityRole="header"
            style={styles.mfaTitle}
          >
            {t('mfaTitle')}
          </Text>
        ) : null}
        <Text variant="bodyMedium" style={styles.intro}>
          {mfa
            ? t('mfaBody', { email: props.pendingEmail ?? login.address })
            : t('codeSent', { email: login.address })}
        </Text>
        <Field
          key={login.mode}
          testID={mfa ? 'mfaCodeField' : 'codeField'}
          label={t(mfa ? 'mfaCode' : 'code')}
          value={login.code}
          onChangeText={login.setCode}
          invalid={login.invalid.code}
          disabled={locked}
          autoFocus
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          onSubmitEditing={() => void login.submit()}
        />
      </View>
    );
  }
  const withPassword = login.mode === 'password';
  return (
    <View style={styles.fields}>
      <Field
        testID="emailField"
        label={t('email')}
        value={login.email}
        onChangeText={login.setEmail}
        invalid={login.invalid.email}
        disabled={locked}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="username"
        returnKeyType={withPassword ? 'next' : 'done'}
        onSubmitEditing={() => {
          if (withPassword) passwordField.current?.focus();
        }}
      />
      {withPassword ? (
        <Field
          testID="passwordField"
          ref={passwordField}
          label={t('password')}
          value={login.password}
          onChangeText={login.setPassword}
          invalid={login.invalid.password}
          disabled={locked}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={() => void login.submit()}
        />
      ) : null}
    </View>
  );
}

function Field({
  invalid,
  ...input
}: ComponentProps<typeof TextInput> & { invalid?: StringKey }) {
  const { t } = useStrings();
  return (
    <View>
      <TextInput
        mode="outlined"
        outlineStyle={styles.outline}
        error={Boolean(invalid)}
        accessibilityLabel={
          typeof input.label === 'string' ? input.label : undefined
        }
        {...input}
      />
      {invalid ? (
        <HelperText type="error" accessibilityLiveRegion="polite">
          {t(invalid)}
        </HelperText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 16 },
  form: { width: '100%', maxWidth: 440, alignSelf: 'center' },
  brand: { alignItems: 'center', marginBottom: 24 },
  card: { padding: 24, borderRadius: 8 },
  outline: { borderRadius: 8 },
  title: { marginBottom: 24 },
  fields: { gap: 16 },
  mfaTitle: { marginBottom: 8 },
  intro: { marginBottom: 16 },
  notice: { marginBottom: 16 },
  error: { marginTop: 16 },
  submit: { marginTop: 24 },
  submitLabel: { marginHorizontal: 8 },
  submitContent: { minHeight: 52 },
  secondary: { marginTop: 8 },
  checkingText: { textAlign: 'center' },
  legal: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
});
