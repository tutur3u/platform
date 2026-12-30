import React, { useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  FlatList,
  StyleSheet,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { formatMessage, getMessages, type Locale } from '../l10n';
import {
  Button,
  IconButton,
  ListRow,
  Screen,
  SearchField,
  Text,
  ThemeProvider,
  useTheme,
} from '../ui';
import { ScreenErrorBoundary } from './ScreenErrorBoundary';
import type { ScreenEntry } from './screenEntry';

/** How long the automatic run leaves each screen open. */
export const PREVIEW_STEP_MS = 700;

type Results = Readonly<Record<string, 'opened' | 'failed'>>;

export interface PreviewAppProps {
  readonly buildScreens: (locale: Locale) => readonly ScreenEntry[];
  readonly initialLocale?: Locale;
}

/**
 * List of every screen with invented data. It belongs to the test app only and
 * shows which screens open on a real phone before they are connected to an
 * account.
 */
export function PreviewApp({
  buildScreens,
  initialLocale = 'en',
}: PreviewAppProps) {
  const systemDark = useColorScheme() === 'dark';
  const [darkChoice, setDarkChoice] = useState<boolean | null>(null);
  const dark = darkChoice ?? systemDark;
  const [locale, setLocale] = useState<Locale>(initialLocale);

  return (
    <SafeAreaProvider>
      <ThemeProvider mode={dark ? 'dark' : 'light'}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <PreviewNavigator
          buildScreens={buildScreens}
          locale={locale}
          onToggleLocale={() => setLocale(locale === 'en' ? 'vi' : 'en')}
          onToggleMode={() => setDarkChoice(!dark)}
        />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function PreviewNavigator({
  buildScreens,
  locale,
  onToggleLocale,
  onToggleMode,
}: {
  readonly buildScreens: PreviewAppProps['buildScreens'];
  readonly locale: Locale;
  readonly onToggleLocale: () => void;
  readonly onToggleMode: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const screens = useMemo(() => buildScreens(locale), [buildScreens, locale]);
  const [query, setQuery] = useState('');
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Results>({});

  const current = openIndex === null ? undefined : screens[openIndex];
  const currentName = current?.name;

  const close = () => {
    setRunning(false);
    setOpenIndex(null);
  };

  useEffect(() => {
    if (currentName === undefined) return;
    // The device log names the last screen if the whole app stops.
    console.log(`[preview] open ${currentName}`);
    setResults((old) =>
      old[currentName] === 'failed' ? old : { ...old, [currentName]: 'opened' }
    );
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        close();
        return true;
      }
    );
    return () => subscription.remove();
  }, [currentName]);

  useEffect(() => {
    if (!running || openIndex === null) return;
    const timer = setTimeout(() => {
      if (openIndex + 1 < screens.length) {
        setOpenIndex(openIndex + 1);
        return;
      }
      setRunning(false);
      setOpenIndex(null);
    }, PREVIEW_STEP_MS);
    return () => clearTimeout(timer);
  }, [running, openIndex, screens.length]);

  const failed = screens.filter((s) => results[s.name] === 'failed').length;
  const opened = screens.filter((s) => results[s.name] === 'opened').length;

  useEffect(() => {
    if (running || opened + failed === 0) return;
    console.log(
      `[preview] ${opened} opened, ${failed} failed, ${screens.length} screens`
    );
  }, [running, opened, failed, screens.length]);

  if (current) {
    return (
      <View style={styles.flex}>
        <View style={styles.flex}>
          <ScreenErrorBoundary
            key={current.name}
            title={m.commonSomethingWentWrong}
            onError={(error) => {
              console.log(`[preview] failed ${current.name}: ${error.message}`);
              setResults((old) => ({ ...old, [current.name]: 'failed' }));
            }}
          >
            {current.element}
          </ScreenErrorBoundary>
        </View>
        <SafeAreaView
          edges={['bottom', 'left', 'right']}
          style={{
            backgroundColor: theme.colors.surfaceSunken,
            paddingHorizontal: theme.space['3'],
          }}
        >
          <View style={[styles.row, { gap: theme.space['2'] }]}>
            <View style={styles.flex}>
              <Text variant="small" numberOfLines={1}>
                {current.name}
              </Text>
            </View>
            <IconButton
              testID="preview-close"
              icon="close"
              accessibilityLabel={m.commonClose}
              onPress={close}
            />
          </View>
        </SafeAreaView>
      </View>
    );
  }

  const needle = query.trim().toLowerCase();
  const rows = screens
    .map((screen, index) => ({ name: screen.name, index }))
    .filter((row) => row.name.toLowerCase().includes(needle));

  return (
    <Screen
      title={m.previewTitle}
      subtitle={formatMessage(
        m.previewCounts,
        { opened, failed, total: screens.length },
        locale
      )}
      backLabel={m.navBack}
      headerRight={
        <>
          <IconButton
            testID="preview-language"
            icon="language-outline"
            accessibilityLabel={m.previewSwitchLanguage}
            onPress={onToggleLocale}
          />
          <IconButton
            testID="preview-mode"
            icon="contrast-outline"
            accessibilityLabel={m.previewSwitchMode}
            onPress={onToggleMode}
          />
        </>
      }
    >
      <View style={{ padding: theme.mobile.gutter, gap: theme.space['3'] }}>
        <SearchField
          testID="preview-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.previewSearch}
          clearLabel={m.commonClear}
        />
        <Button
          testID="preview-open-all"
          label={m.previewOpenAll}
          onPress={() => {
            if (screens.length === 0) return;
            setResults({});
            setOpenIndex(0);
            setRunning(true);
          }}
          fullWidth
        />
      </View>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.name}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const result = results[item.name];
          return (
            <ListRow
              testID={`preview-row-${item.name}`}
              title={item.name}
              value={
                result === 'failed'
                  ? m.previewFailed
                  : result === 'opened'
                    ? m.previewOpened
                    : undefined
              }
              destructive={result === 'failed'}
              showChevron
              divider
              onPress={() => setOpenIndex(item.index)}
            />
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
