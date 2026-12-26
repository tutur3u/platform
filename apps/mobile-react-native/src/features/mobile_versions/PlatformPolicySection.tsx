import React from 'react';
import { View } from 'react-native';
import type { Messages } from '../../l10n';
import { Section, Switch, TextField, useTheme } from '../../ui';
import type {
  MobilePlatformVersionPolicy,
  MobilePolicyPlatform,
  MobileVersionValidationErrorKind,
  MobileVersionValidationErrors,
} from './types';

export interface PlatformPolicySectionProps {
  platform: MobilePolicyPlatform;
  policy: MobilePlatformVersionPolicy;
  errors: MobileVersionValidationErrors;
  messages: Messages;
  onChange: (patch: Partial<MobilePlatformVersionPolicy>) => void;
}

function describe(
  kind: MobileVersionValidationErrorKind | undefined,
  m: Messages
): string | undefined {
  switch (kind) {
    case undefined:
      return undefined;
    case 'versionFormat':
      return m.settingsMobileVersionsValidationVersionFormat;
    case 'storeUrlRequired':
      return m.settingsMobileVersionsValidationStoreUrlRequired;
    case 'storeUrlInvalid':
      return m.settingsMobileVersionsValidationStoreUrlInvalid;
    case 'effectiveAtLeastMinimum':
      return m.settingsMobileVersionsValidationEffectiveAtLeastMinimum;
  }
}

export function PlatformPolicySection({
  platform,
  policy,
  errors,
  messages: m,
  onChange,
}: PlatformPolicySectionProps) {
  const theme = useTheme();
  const ios = platform === 'ios';

  return (
    <Section
      title={
        ios
          ? m.settingsMobileVersionsIosTitle
          : m.settingsMobileVersionsAndroidTitle
      }
      grouped={false}
    >
      <View style={{ gap: theme.space['3'] }}>
        <TextField
          label={m.settingsMobileVersionsEffectiveVersion}
          helperText={m.settingsMobileVersionsEffectiveVersionDescription}
          value={policy.effectiveVersion ?? ''}
          onChangeText={(effectiveVersion) => onChange({ effectiveVersion })}
          placeholder={m.settingsMobileVersionsVersionPlaceholder}
          errorText={describe(
            errors[`${platform}.effectiveVersion`] ??
              errors[`${platform}.compare`],
            m
          )}
          autoCapitalize="none"
          autoCorrect={false}
          testID={`${platform}.effectiveVersion`}
        />
        <TextField
          label={m.settingsMobileVersionsMinimumVersion}
          helperText={m.settingsMobileVersionsMinimumVersionDescription}
          value={policy.minimumVersion ?? ''}
          onChangeText={(minimumVersion) => onChange({ minimumVersion })}
          placeholder={m.settingsMobileVersionsVersionPlaceholder}
          errorText={describe(errors[`${platform}.minimumVersion`], m)}
          autoCapitalize="none"
          autoCorrect={false}
          testID={`${platform}.minimumVersion`}
        />
        <TextField
          label={m.settingsMobileVersionsStoreUrl}
          helperText={m.settingsMobileVersionsStoreUrlDescription}
          value={policy.storeUrl ?? ''}
          onChangeText={(storeUrl) => onChange({ storeUrl })}
          placeholder={m.settingsMobileVersionsStoreUrlPlaceholder}
          errorText={describe(errors[`${platform}.storeUrl`], m)}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          testID={`${platform}.storeUrl`}
        />
        <Switch
          label={m.settingsMobileVersionsOtpEnabled}
          description={
            ios
              ? m.settingsMobileVersionsIosOtpDescription
              : m.settingsMobileVersionsAndroidOtpDescription
          }
          value={policy.otpEnabled}
          onValueChange={(otpEnabled) => onChange({ otpEnabled })}
          testID={`${platform}.otpEnabled`}
        />
      </View>
    </Section>
  );
}
