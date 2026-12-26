import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  filterSafeAboutLinks,
  formatAppVersionLabel,
  validateHttpsAboutUrl,
} from './aboutLogic';
import type {
  AboutAppVersionInfo,
  AboutLinkItem,
  OpenSourceLicenseItem,
} from './restTypes';

export interface AboutSettingsScreenProps {
  /** Account + workspace key; changing it closes open sheets, resets copy/link state, and ignores late answers. */
  scopeKey: string;
  status: ScreenStatus;
  appVersion: AboutAppVersionInfo | null;
  links?: readonly AboutLinkItem[];
  licenses?: readonly OpenSourceLicenseItem[];
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onOpenFeedback?: () => void;
  onOpenReleaseNotes?: () => void;
  onReplayOnboarding?: () => void;
  onOpenLicenses?: () => void;
  onCopyVersion?: (versionText: string) => void | Promise<void>;
  onOpenLink?: (httpsUrl: string) => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

export function AboutSettingsScreen({
  scopeKey,
  status,
  appVersion,
  links,
  licenses,
  offline = false,
  errorBanner,
  locale = 'en',
  onOpenFeedback,
  onOpenReleaseNotes,
  onReplayOnboarding,
  onOpenLicenses,
  onCopyVersion,
  onOpenLink,
  onRetry,
  onBack,
  errorDescription,
}: AboutSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [licensesOpen, setLicensesOpen] = useState(false);
  const [versionCopied, setVersionCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const prevScopeRef = useRef(scopeKey);
  const copyGenRef = useRef(0);
  const linkGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    copyGenRef.current += 1;
    linkGenRef.current += 1;
    setLicensesOpen(false);
    setVersionCopied(false);
    setCopyError(null);
    setLinkError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (status !== 'no-permission') return;
    copyGenRef.current += 1;
    linkGenRef.current += 1;
    setLicensesOpen(false);
    setVersionCopied(false);
    setCopyError(null);
    setLinkError(null);
  }, [status]);

  const copyLock = useSubmitLock();
  const linkLock = useSubmitLock();

  const versionLabel = useMemo(
    () => formatAppVersionLabel(appVersion),
    [appVersion]
  );

  useEffect(() => {
    setVersionCopied(false);
  }, [versionLabel]);
  const hasCopyableVersion =
    appVersion !== null && appVersion.version.trim().length > 0;

  const safeLinks = useMemo(() => filterSafeAboutLinks(links), [links]);

  const handleCopyVersion = useCallback(() => {
    if (!onCopyVersion || !hasCopyableVersion || copyLock.isLocked) return;
    copyLock.run(async () => {
      const generation = ++copyGenRef.current;
      setCopyError(null);
      try {
        await onCopyVersion(versionLabel);
        if (mountedRef.current && copyGenRef.current === generation) {
          setVersionCopied(true);
        }
      } catch {
        if (mountedRef.current && copyGenRef.current === generation) {
          setVersionCopied(false);
          setCopyError(m.settingsCopyFailed);
        }
      }
    });
  }, [
    copyLock,
    hasCopyableVersion,
    m.settingsCopyFailed,
    onCopyVersion,
    versionLabel,
  ]);

  const handleOpenLink = useCallback(
    (rawUrl: string) => {
      const checked = validateHttpsAboutUrl(rawUrl);
      if (checked === null || !onOpenLink) {
        setLinkError(m.settingsLinkOpenError);
        return;
      }
      if (linkLock.isLocked) return;
      linkLock.run(async () => {
        const generation = ++linkGenRef.current;
        setLinkError(null);
        try {
          await onOpenLink(checked);
        } catch {
          if (mountedRef.current && linkGenRef.current === generation) {
            setLinkError(m.settingsLinkOpenError);
          }
        }
      });
    },
    [linkLock, m.settingsLinkOpenError, onOpenLink]
  );

  const supportRows = useMemo(() => {
    const rows: {
      readonly id: string;
      readonly title: string;
      readonly subtitle?: string;
      readonly icon:
        | 'chatbox-ellipses-outline'
        | 'sparkles-outline'
        | 'compass-outline';
      readonly onPress: () => void;
    }[] = [];
    if (onOpenFeedback) {
      rows.push({
        id: 'feedback',
        title: m.feedbackTitle,
        icon: 'chatbox-ellipses-outline',
        onPress: onOpenFeedback,
      });
    }
    if (onOpenReleaseNotes) {
      rows.push({
        id: 'whats-new',
        title: m.settingsWhatsNew,
        subtitle: m.settingsWhatsNewDescription,
        icon: 'sparkles-outline',
        onPress: onOpenReleaseNotes,
      });
    }
    if (onReplayOnboarding) {
      rows.push({
        id: 'replay-onboarding',
        title: m.connectedOnboardingSettingsTitle,
        icon: 'compass-outline',
        onPress: onReplayOnboarding,
      });
    }
    return rows;
  }, [
    m.connectedOnboardingSettingsTitle,
    m.feedbackTitle,
    m.settingsWhatsNew,
    m.settingsWhatsNewDescription,
    onOpenFeedback,
    onOpenReleaseNotes,
    onReplayOnboarding,
  ]);

  const canOpenLicenses = Boolean(onOpenLicenses || licenses !== undefined);
  const hasSavedContent =
    supportRows.length > 0 ||
    canOpenLicenses ||
    hasCopyableVersion ||
    (safeLinks.length > 0 && Boolean(onOpenLink));
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedContent ? 'empty' : status;

  return (
    <Screen
      testID="about-settings-screen"
      title={m.settingsAboutSupportTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="information-circle-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsAboutSectionTitle,
          emptyDescription: m.settingsAboutSectionDescription,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={scopeKey}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['5'],
          }}
        >
          {copyError ? (
            <Banner testID="about-copy-error" tone="error" title={copyError} />
          ) : null}

          {linkError ? (
            <Banner testID="about-link-error" tone="error" title={linkError} />
          ) : null}

          {supportRows.length > 0 ? (
            <Section title={m.settingsSupportGroup}>
              {supportRows.map((row, index) => (
                <ListRow
                  key={row.id}
                  testID={`about-row-${row.id}`}
                  title={row.title}
                  subtitle={row.subtitle}
                  leadingIcon={row.icon}
                  showChevron
                  divider={index < supportRows.length - 1}
                  onPress={row.onPress}
                />
              ))}
            </Section>
          ) : null}

          <Section title={m.settingsAboutSectionTitle}>
            {canOpenLicenses ? (
              <ListRow
                testID="about-row-licenses"
                title={m.settingsLicensesSectionTitle}
                subtitle={m.settingsLicensesSectionDescription}
                leadingIcon="document-text-outline"
                showChevron
                divider
                onPress={() => {
                  if (onOpenLicenses) {
                    onOpenLicenses();
                  } else {
                    setLicensesOpen(true);
                  }
                }}
              />
            ) : null}

            <View
              testID="about-version-row"
              style={[
                styles.versionRow,
                {
                  minHeight: theme.mobile.listRowMinHeight,
                  paddingHorizontal: theme.space['4'],
                  paddingVertical: theme.space['3'],
                  gap: theme.space['3'],
                },
              ]}
            >
              <View style={styles.versionBody}>
                <Text variant="ui">{m.settingsAppVersion}</Text>
                <Text variant="body-sm" tone="muted">
                  {m.settingsVersionTileDescription}
                </Text>
                <Text
                  testID="about-version-value"
                  variant="ui-sm"
                  selectable
                  style={{ marginTop: theme.space['1'] }}
                >
                  {versionLabel}
                </Text>
              </View>

              <View style={[styles.versionTrailing, { gap: theme.space['1'] }]}>
                {versionCopied ? (
                  <Badge
                    testID="about-version-copied-badge"
                    label={m.settingsVersionCopied}
                    tone="green"
                    calm
                  />
                ) : null}
                {onCopyVersion && hasCopyableVersion ? (
                  <IconButton
                    testID="about-copy-version"
                    icon="copy-outline"
                    accessibilityLabel={m.commonCopy}
                    disabled={copyLock.isLocked}
                    onPress={handleCopyVersion}
                  />
                ) : null}
              </View>
            </View>
          </Section>

          {safeLinks.length > 0 && onOpenLink ? (
            <Section title={m.settingsAboutLinksGroup}>
              {safeLinks.map((link, index) => (
                <ListRow
                  key={link.id}
                  testID={`about-link-${link.id}`}
                  title={link.label}
                  subtitle={link.subtitle}
                  leadingIcon="open-outline"
                  showChevron
                  divider={index < safeLinks.length - 1}
                  disabled={linkLock.isLocked}
                  onPress={() => handleOpenLink(link.url)}
                />
              ))}
            </Section>
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Sheet
        testID="about-licenses-sheet"
        visible={licensesOpen && !onOpenLicenses && status !== 'no-permission'}
        onClose={() => setLicensesOpen(false)}
        title={m.settingsLicensesSectionTitle}
        closeLabel={m.commonClose}
      >
        <View style={{ gap: theme.space['3'] }}>
          {!licenses || licenses.length === 0 ? (
            <EmptyState
              testID="about-licenses-empty"
              icon="document-text-outline"
              tone="gray"
              title={m.settingsLicensesEmpty}
            />
          ) : (
            licenses.map((item) => {
              const safeLicenseUrl = validateHttpsAboutUrl(item.url);
              return (
                <Card
                  key={item.packageName}
                  testID={`about-license-${item.packageName}`}
                >
                  <View style={{ gap: theme.space['2'] }}>
                    <Text variant="ui" accessibilityRole="header">
                      {item.packageName}
                    </Text>
                    <Text variant="body-sm" tone="muted" selectable>
                      {item.licenseText}
                    </Text>
                    {safeLicenseUrl && onOpenLink ? (
                      <Button
                        testID={`about-license-link-${item.packageName}`}
                        label={m.settingsLearnMore}
                        variant="outline"
                        size="sm"
                        icon="open-outline"
                        onPress={() => handleOpenLink(safeLicenseUrl)}
                      />
                    ) : null}
                  </View>
                </Card>
              );
            })
          )}
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  versionBody: {
    flex: 1,
    gap: 2,
  },
  versionTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
