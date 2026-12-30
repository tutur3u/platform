import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import { formatDateKey, parseDateKey } from '../../logic/shared/zonedTime';
import {
  Banner,
  Button,
  Card,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { InstalledAppVersionInfo, ReleaseNoteEntry } from './partsTypes';
import {
  filterSafeReleaseLinks,
  validateHttpsReleaseUrl,
} from './releaseNotesLogic';

export interface ReleaseNotesScreenProps {
  /** Account + workspace key; changing it resets expanded cards and link errors. */
  scopeKey: string;
  status: ScreenStatus;
  releases: readonly ReleaseNoteEntry[];
  appVersion?: InstalledAppVersionInfo | null;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onOpenLink?: (httpsUrl: string) => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatReleaseDate(value: string | Date, locale: Locale): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
        value
      );
    } catch {
      return value.toISOString().slice(0, 10);
    }
  }
  const trimmed = value.trim();
  if (DATE_ONLY_RE.test(trimmed)) {
    const cal = parseDateKey(trimmed);
    if (!cal) return value;
    const localDate = new Date(cal.year, cal.month - 1, cal.day);
    try {
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
        localDate
      );
    } catch {
      return formatDateKey(cal);
    }
  }
  const parsed = parseTimestamp(trimmed);
  if (!parsed) return value;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
      parsed
    );
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

export function ReleaseNotesScreen({
  scopeKey,
  status,
  releases,
  appVersion,
  offline = false,
  errorBanner,
  locale = 'en',
  onOpenLink,
  onRetry,
  onBack,
  errorDescription,
}: ReleaseNotesScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const firstVersion = releases[0]?.version ?? null;
  const [expandedVersions, setExpandedVersions] = useState<ReadonlySet<string>>(
    () => (firstVersion ? new Set([firstVersion]) : new Set())
  );
  const [linkError, setLinkError] = useState<string | null>(null);

  const prevScopeRef = useRef(scopeKey);
  const initializedForScopeRef = useRef<string | null>(
    firstVersion ? scopeKey : null
  );
  const generationRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      generationRef.current += 1;
      setLinkError(null);
      initializedForScopeRef.current = firstVersion ? scopeKey : null;
      setExpandedVersions(firstVersion ? new Set([firstVersion]) : new Set());
      return;
    }
    if (initializedForScopeRef.current !== scopeKey && firstVersion !== null) {
      initializedForScopeRef.current = scopeKey;
      setExpandedVersions(new Set([firstVersion]));
    }
  }, [scopeKey, firstVersion]);

  const toggleVersion = useCallback((version: string) => {
    setExpandedVersions((prev) => {
      const next = new Set(prev);
      if (next.has(version)) {
        next.delete(version);
      } else {
        next.add(version);
      }
      return next;
    });
  }, []);

  const handleOpenLink = useCallback(
    (rawUrl: string) => {
      const checked = validateHttpsReleaseUrl(rawUrl);
      if (checked === null || !onOpenLink) {
        setLinkError(m.settingsLinkOpenError);
        return;
      }
      setLinkError(null);
      const generation = ++generationRef.current;
      Promise.resolve()
        .then(() => onOpenLink(checked))
        .catch(() => {
          if (mountedRef.current && generationRef.current === generation) {
            setLinkError(m.settingsLinkOpenError);
          }
        });
    },
    [m.settingsLinkOpenError, onOpenLink]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && releases.length === 0 ? 'empty' : status;

  const versionHeaderText = useMemo(() => {
    if (!appVersion) return m.settingsAppVersion;
    return `${m.settingsAppVersion} · ${appVersion.version} (${appVersion.buildNumber})`;
  }, [appVersion, m.settingsAppVersion]);

  return (
    <Screen
      testID="release-notes-screen"
      title={m.settingsWhatsNew}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={releases.length > 0}
        errorBanner={errorBanner}
        emptyIcon="sparkles-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsReleaseNotesEmpty,
          errorTitle: m.settingsReleaseHistoryUnavailable,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          key={scopeKey}
          data={releases}
          keyExtractor={(item) => item.version}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['2'], marginBottom: theme.space['2'] }}
            >
              <Text variant="body-sm" tone="muted">
                {m.settingsReleaseHistoryDescription}
              </Text>
              <Text
                testID="release-notes-app-version"
                variant="ui-sm"
                tone="primary"
              >
                {versionHeaderText}
              </Text>
              {linkError ? (
                <Banner
                  testID="release-notes-link-error"
                  tone="error"
                  title={linkError}
                />
              ) : null}
            </View>
          }
          renderItem={({ item }) => {
            const expanded = expandedVersions.has(item.version);
            const dateLabel = formatReleaseDate(item.date, locale);
            const safeLinks = filterSafeReleaseLinks(item.links);
            const sections = item.sections ?? [];
            const hasDetails =
              item.changes.length > 0 ||
              sections.some((section) => section.items.length > 0) ||
              safeLinks.length > 0;

            return (
              <Card testID={`release-card-${item.version}`} padded={false}>
                <Pressable
                  testID={`release-card-toggle-${item.version}`}
                  accessibilityRole="button"
                  accessibilityLabel={formatMessage(
                    expanded
                      ? m.settingsReleaseCollapseVersion
                      : m.settingsReleaseExpandVersion,
                    { version: item.version },
                    locale
                  )}
                  accessibilityState={{ expanded }}
                  onPress={() => toggleVersion(item.version)}
                  style={({ pressed }) => [
                    styles.cardHeader,
                    {
                      minHeight: Math.max(
                        theme.mobile.listRowMinHeight,
                        theme.mobile.touchTarget
                      ),
                      paddingHorizontal: theme.space['4'],
                      paddingVertical: theme.space['3'],
                      backgroundColor: pressed
                        ? theme.colors.hover
                        : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.headerText}>
                    <Text variant="heading" accessibilityRole="header">
                      {item.version}
                    </Text>
                    {dateLabel ? (
                      <Text variant="body-sm" tone="muted">
                        {dateLabel}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={expanded ? 'chevron-up' : 'chevron-down'}
                    size={18}
                    color={theme.colors.mutedForeground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                </Pressable>

                {expanded ? (
                  <View
                    testID={`release-card-body-${item.version}`}
                    style={[
                      styles.cardBody,
                      {
                        borderTopColor: theme.colors.border,
                        paddingHorizontal: theme.space['4'],
                        paddingVertical: theme.space['3'],
                        gap: theme.space['2'],
                      },
                    ]}
                  >
                    {!hasDetails ? (
                      <Text variant="body-sm" tone="muted">
                        {m.settingsReleaseNoDetails}
                      </Text>
                    ) : (
                      <>
                        {item.changes.map((change, idx) => (
                          <View
                            key={`${item.version}-change-${idx}`}
                            style={[
                              styles.bulletRow,
                              { gap: theme.space['2'] },
                            ]}
                          >
                            <View
                              accessible={false}
                              style={[
                                styles.bulletDot,
                                { backgroundColor: theme.colors.primary },
                              ]}
                            />
                            <Text variant="body-sm" style={styles.bulletText}>
                              {change}
                            </Text>
                          </View>
                        ))}

                        {sections.map((section, sectionIdx) => (
                          <View
                            key={`${item.version}-section-${sectionIdx}`}
                            style={{
                              gap: theme.space['1.5'],
                              marginTop: theme.space['1'],
                            }}
                          >
                            <Text variant="ui-sm" accessibilityRole="header">
                              {section.heading}
                            </Text>
                            {section.items.map((entry, entryIdx) => (
                              <View
                                key={`${item.version}-section-${sectionIdx}-${entryIdx}`}
                                style={[
                                  styles.bulletRow,
                                  { gap: theme.space['2'] },
                                ]}
                              >
                                <View
                                  accessible={false}
                                  style={[
                                    styles.bulletDot,
                                    { backgroundColor: theme.colors.primary },
                                  ]}
                                />
                                <Text
                                  variant="body-sm"
                                  style={styles.bulletText}
                                >
                                  {entry}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ))}

                        {safeLinks.length > 0 && onOpenLink ? (
                          <View
                            style={[styles.linksRow, { gap: theme.space['2'] }]}
                          >
                            {safeLinks.map((link, linkIdx) => (
                              <Button
                                key={`${item.version}-link-${linkIdx}`}
                                testID={`release-link-${item.version}-${linkIdx}`}
                                label={link.label}
                                variant="outline"
                                size="sm"
                                icon="open-outline"
                                onPress={() => handleOpenLink(link.url)}
                              />
                            ))}
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                ) : null}
              </Card>
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  cardBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  bulletDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 7,
  },
  bulletText: {
    flex: 1,
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 4,
  },
});
