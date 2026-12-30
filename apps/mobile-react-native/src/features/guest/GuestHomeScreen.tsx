import React from 'react';
import { ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  ListRow,
  Screen,
  Section,
  SkeletonRows,
  useTheme,
  type IconName,
} from '../../ui';
import type { GuestLibraryKind, GuestProductKey } from './types';

export type GuestHomeState =
  | 'loading'
  | 'ready'
  | 'downloadsBlocked'
  | 'storageError';

export interface GuestHomeScreenProps {
  state: GuestHomeState;
  locale?: Locale;
  onSelectProduct: (product: GuestProductKey) => void;
  onSelectLibrary: (kind: GuestLibraryKind) => void;
  onSignIn: () => void;
  onRetry?: () => void;
}

const PRODUCT_META: readonly { key: GuestProductKey; icon: IconName }[] = [
  { key: 'tasks', icon: 'checkbox-outline' },
  { key: 'notes', icon: 'document-text-outline' },
  { key: 'calendar', icon: 'calendar-outline' },
  { key: 'habits', icon: 'flame-outline' },
  { key: 'finance', icon: 'wallet-outline' },
  { key: 'timer', icon: 'timer-outline' },
  { key: 'documents', icon: 'reader-outline' },
  { key: 'contacts', icon: 'people-outline' },
  { key: 'inventory', icon: 'cube-outline' },
  { key: 'mail', icon: 'mail-outline' },
];

const LIBRARY_META: readonly { key: GuestLibraryKind; icon: IconName }[] = [
  { key: 'chat', icon: 'chatbubbles-outline' },
  { key: 'drive', icon: 'folder-outline' },
  { key: 'cms', icon: 'newspaper-outline' },
  { key: 'education', icon: 'school-outline' },
  { key: 'meet', icon: 'videocam-outline' },
];

export function GuestHomeScreen({
  state,
  locale = 'en',
  onSelectProduct,
  onSelectLibrary,
  onSignIn,
  onRetry,
}: GuestHomeScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const productTitles: Record<GuestProductKey, string> = {
    tasks: m.tasksTitle,
    notes: m.notesTitle,
    calendar: m.calendarTitle,
    habits: m.habitsTitle,
    finance: m.financeTitle,
    timer: m.timerTitle,
    documents: m.documentsTitle,
    contacts: m.contactsTitle,
    inventory: m.inventoryTitle,
    mail: m.guestMail,
  };

  const libraryLabels: Record<
    GuestLibraryKind,
    { title: string; subtitle: string }
  > = {
    chat: { title: m.chatTitle, subtitle: m.guestDrafts },
    drive: { title: m.driveTitle, subtitle: m.guestTextFiles },
    cms: { title: m.cmsTitleApp, subtitle: m.guestArticles },
    education: { title: m.educationTitle, subtitle: m.guestLessons },
    meet: { title: m.meetTitle, subtitle: m.guestMeetings },
  };

  return (
    <Screen
      title={m.guestOffline}
      backLabel={m.navBack}
      headerRight={
        <Button
          testID="guest-sign-in"
          label={m.loginSignIn}
          size="sm"
          variant="primary"
          disabled={state === 'loading'}
          onPress={onSignIn}
        />
      }
    >
      {state === 'loading' ? (
        <View style={{ padding: theme.mobile.gutter }}>
          <SkeletonRows count={6} loadingLabel={m.commonLoading} />
        </View>
      ) : state === 'downloadsBlocked' ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <EmptyState
            icon="cloud-download-outline"
            title={m.guestDownloads}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        </View>
      ) : state === 'storageError' ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <ErrorState
            title={m.guestStorageError}
            retryLabel={onRetry ? m.commonRetry : undefined}
            onRetry={onRetry}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          <Banner
            testID="guest-device-only-banner"
            title={m.guestDeviceOnly}
            tone="info"
          />

          <Section title={m.navHome} grouped>
            {PRODUCT_META.map((item, idx) => (
              <ListRow
                key={item.key}
                testID={`guest-product-${item.key}`}
                title={productTitles[item.key]}
                leadingIcon={item.icon}
                showChevron
                divider={idx < PRODUCT_META.length - 1}
                onPress={() => onSelectProduct(item.key)}
              />
            ))}
          </Section>

          <Section title={m.guestTextFiles} grouped>
            {LIBRARY_META.map((item, idx) => (
              <ListRow
                key={item.key}
                testID={`guest-library-${item.key}`}
                title={libraryLabels[item.key].title}
                subtitle={libraryLabels[item.key].subtitle}
                leadingIcon={item.icon}
                showChevron
                divider={idx < LIBRARY_META.length - 1}
                onPress={() => onSelectLibrary(item.key)}
              />
            ))}
          </Section>
        </ScrollView>
      )}
    </Screen>
  );
}
