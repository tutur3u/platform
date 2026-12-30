import React, { useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AuthService } from '../auth/auth-service';
import type { ProviderAvailability } from '../auth/provider-availability';
import {
  type SecurityChallenge,
  TurnstileChallenge,
} from '../auth/security-check';
import { formatMessage, getMessages, type Locale } from '../l10n';
import type { SignInNotice } from '../state/app-session';
import { Banner, Button, Text, TextField, useTheme } from '../ui';
import { KeptDataNotice } from './KeptDataNotice';
import { ProviderButtons } from './ProviderButtons';
import { SecurityCheckHost } from './SecurityCheckHost';
import { useLogin } from './useLogin';

export interface LoginScreenProps {
  readonly auth: AuthService;
  readonly challenge: SecurityChallenge;
  readonly providers: ProviderAvailability;
  /** Required configuration this build is missing. */
  readonly missingConfig: readonly string[];
  readonly notice: SignInNotice | null;
  readonly keptData: boolean;
  readonly locale: Locale;
}

const legalUrl = (path: string, locale: Locale) =>
  `https://tuturuuu.com${locale === 'vi' ? '/vi' : ''}${path}`;

export function LoginScreen({
  auth,
  challenge,
  providers: availability,
  missingConfig,
  notice,
  keptData,
  locale,
}: LoginScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const login = useLogin(auth, challenge, availability);
  const providers = useSyncExternalStore(
    availability.watch,
    availability.getSnapshot
  );
  const { busy, checking, error, invalid } = login;
  const misconfigured = missingConfig.length > 0;
  const locked = misconfigured || busy;
  const secondStep = login.mode === 'mfaCode';
  const open = (path: string) => () =>
    void Linking.openURL(legalUrl(path, locale)).catch(() => undefined);

  return (
    <SafeAreaView
      testID="loginScreen"
      style={[styles.fill, { backgroundColor: theme.colors.background }]}
    >
      {/* Android draws edge to edge, so its window does not resize either. */}
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <ScrollView
          contentContainerStyle={[styles.scroll, { padding: theme.space['5'] }]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.form, { gap: theme.space['4'] }]}>
            {keptData ? <KeptDataNotice locale={locale} /> : null}
            <View style={{ gap: theme.space['1'] }}>
              <Text variant="title" accessibilityRole="header">
                {secondStep ? m.mfaTwoStepTitle : m.connectedSignInTitle}
              </Text>
              <Text tone="muted">
                {secondStep
                  ? formatMessage(m.connectedMfaBody, {
                      email: auth.pendingSecondFactorEmail ?? login.address,
                    })
                  : m.connectedSignInSubtitle}
              </Text>
            </View>
            {misconfigured ? (
              <Banner
                tone="error"
                title={formatMessage(m.connectedConfigMissing, {
                  names: missingConfig.join(', '),
                })}
              />
            ) : null}
            {notice && !error ? (
              <Banner testID="signInNotice" tone="warning" title={m[notice]} />
            ) : null}
            {secondStep ? (
              <TextField
                testID="mfaCodeField"
                label={m.mfaCodeLabel}
                placeholder="123456"
                value={login.code}
                onChangeText={login.setCode}
                errorText={invalid.code && m[invalid.code]}
                editable={!locked}
                autoFocus
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                onSubmitEditing={() => void login.submit()}
              />
            ) : (
              <>
                <TextField
                  testID="emailField"
                  label={m.emailLabel}
                  placeholder={m.loginEmailPlaceholder}
                  value={login.email}
                  onChangeText={login.setEmail}
                  errorText={invalid.email && m[invalid.email]}
                  editable={!locked}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="username"
                  returnKeyType="next"
                />
                <TextField
                  testID="passwordField"
                  label={m.passwordLabel}
                  placeholder={m.connectedPasswordPlaceholder}
                  value={login.password}
                  onChangeText={login.setPassword}
                  errorText={invalid.password && m[invalid.password]}
                  editable={!locked}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="current-password"
                  textContentType="password"
                  onSubmitEditing={() => void login.submit()}
                />
              </>
            )}
            {error ? (
              <Banner
                testID="signInError"
                tone="error"
                title={formatMessage(m[error.key], error.args ?? {})}
              />
            ) : null}
            <Button
              testID="signInButton"
              label={secondStep ? m.mfaVerify : m.connectedSignIn}
              size="lg"
              fullWidth
              disabled={locked}
              loading={busy && !login.provider}
              onPress={() => void login.submit()}
            />
            {checking ? (
              <>
                <Text
                  variant="small"
                  tone="muted"
                  align="center"
                  accessibilityLiveRegion="polite"
                >
                  {m.connectedChecking}
                </Text>
                <Button
                  testID="cancelCheck"
                  label={m.commonCancel}
                  variant="ghost"
                  onPress={login.cancelCheck}
                />
              </>
            ) : secondStep ? (
              <Button
                testID="mfaCancel"
                label={m.connectedCancelSignIn}
                variant="ghost"
                disabled={busy}
                onPress={() => void login.cancelSecondFactor()}
              />
            ) : (
              <ProviderButtons
                providers={providers}
                running={login.provider}
                disabled={locked}
                locale={locale}
                onPress={(provider) => void login.signInWith(provider)}
              />
            )}
            {login.provider ? (
              <>
                <ActivityIndicator
                  color={theme.colors.primary}
                  accessibilityLabel={m.commonLoading}
                />
                <Button
                  testID="cancelProvider"
                  label={m.commonCancel}
                  variant="ghost"
                  onPress={login.cancelProvider}
                />
              </>
            ) : null}
            <View style={[styles.legal, { gap: theme.space['2'] }]}>
              <Button
                label={m.authTermsLink}
                variant="ghost"
                size="sm"
                onPress={open('/terms')}
              />
              <Button
                label={m.authPrivacyLink}
                variant="ghost"
                size="sm"
                onPress={open('/privacy')}
              />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {challenge instanceof TurnstileChallenge ? (
        <SecurityCheckHost challenge={challenge} locale={locale} />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center' },
  form: { width: '100%', maxWidth: 440, alignSelf: 'center' },
  legal: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
});
