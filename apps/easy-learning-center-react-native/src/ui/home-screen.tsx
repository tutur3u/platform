import { useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Appbar, BottomNavigation, useTheme } from 'react-native-paper';
import type { ParentUser } from '../auth/auth-service';
import { useStrings } from '../l10n/context';
import type { Language } from '../l10n/strings';
import type { ParentController, ParentState } from '../state/parent-controller';
import { AccountMenu, SignOutDialog } from './account-menu';
import { useReturnToApp } from './app-state';
import { ChildPicker, ChildSwitcher } from './child-switcher';
import { type Section, SectionList, sections } from './sections';
import {
  ErrorView,
  MessageView,
  SkeletonList,
  useRefresher,
} from './state-views';

// Titles follow each platform: centered on iOS, leading on Android.
const appBarMode = Platform.OS === 'ios' ? 'center-aligned' : 'small';

export function HomeScreen(props: {
  user: ParentUser;
  controller: ParentController;
  onSignOut: () => Promise<void>;
  onLanguage: (language: Language) => void;
}) {
  const { t } = useStrings();
  const { colors } = useTheme();
  const { controller } = props;
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  // The center may have withdrawn something while the app was away.
  useReturnToApp(controller.refresh);
  const [section, setSection] = useState<Section>('results');
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const child = state.children.find(({ id }) => id === state.selectedChildId);

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      <Appbar.Header mode={appBarMode}>
        <Appbar.Content title={t('appName')} />
        <AccountMenu
          email={props.user.email}
          onLanguage={props.onLanguage}
          onSignOut={() => setConfirming(true)}
        />
      </Appbar.Header>
      {child ? (
        <ChildSwitcher
          child={child}
          onPress={
            state.children.length > 1 ? () => setPicking(true) : undefined
          }
        />
      ) : null}
      <View style={styles.fill}>
        <HomeBody
          state={state}
          section={section}
          controller={controller}
          onSignOut={() => setConfirming(true)}
        />
      </View>
      {child ? (
        <BottomNavigation.Bar
          navigationState={{
            index: sections.findIndex(({ key }) => key === section),
            routes: sections.map(({ key, icon }) => ({
              key,
              title: t(key),
              accessibilityLabel: t(key),
              focusedIcon: icon,
              testID: `tab-${key}`,
            })),
          }}
          onTabPress={({ route }) => setSection(route.key as Section)}
          style={{ backgroundColor: colors.elevation.level2 }}
        />
      ) : null}
      <ChildPicker
        visible={picking}
        items={state.children}
        selectedId={state.selectedChildId}
        onDismiss={() => setPicking(false)}
        onPick={(childId) => {
          setPicking(false);
          void controller.selectChild(childId);
        }}
      />
      <SignOutDialog
        visible={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void props.onSignOut();
        }}
      />
    </View>
  );
}

function HomeBody(props: {
  state: ParentState;
  section: Section;
  controller: ParentController;
  onSignOut: () => void;
}) {
  const { t } = useStrings();
  const { state, controller } = props;
  const refresher = useRefresher(controller.refresh);
  const { childrenStatus, detailStatus } = state;
  if (childrenStatus === 'failed' || detailStatus === 'failed') {
    return (
      <ErrorView
        failure={state.failure}
        onRetry={
          childrenStatus === 'failed'
            ? controller.refresh
            : controller.retryDetail
        }
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (childrenStatus !== 'ready') return <SkeletonList refresher={refresher} />;
  if (state.children.length === 0) {
    return (
      <MessageView
        icon="family-restroom"
        title={t('noChildren')}
        body={t('noChildrenBody')}
        onRetry={controller.refresh}
        refresher={refresher}
      />
    );
  }
  if (!state.detail) return <SkeletonList refresher={refresher} />;
  return (
    <SectionList
      section={props.section}
      detail={state.detail}
      refresher={refresher}
    />
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
