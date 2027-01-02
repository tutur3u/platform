import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  BackHandler,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Appbar, BottomNavigation } from 'react-native-paper';
import type { ParentUser } from '../auth/auth-service';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStrings } from '../l10n/context';
import type { Language, Translate } from '../l10n/strings';
import type { ItemNotice } from '../data/notices';
import type { Server } from '../data/parent-api';
import { type Notices, unreadCount } from '../state/notices';
import type {
  OpenedDaily,
  OpenedReport,
  ParentController,
  ParentState,
} from '../state/parent-controller';
import { SettingsAction, SettingsScreen, SignOutDialog } from './account-menu';
import type { Preferences } from './preferences';
import { useReturnToApp } from './app-state';
import { ChildPicker, ChildSwitcher, childName } from './child-switcher';
import { Wordmark } from './brand';
import { formatPeriod, formatShortDay } from './format';
import { InboxScreen } from './inbox-screen';
import { InvoiceScreen } from './invoices/invoice-screen';
import { MessageScreen } from './messages/message-screen';
import { type ReportKind, ReportsBody } from './reports/reports-body';
import { useBrandTheme } from './theme';
import { GradeList, InvoiceList, type Section, sections } from './sections';
import {
  ErrorView,
  MessageView,
  SkeletonList,
  useRefresher,
} from './state-views';

// Titles follow each platform: centered on iOS, leading on Android.
const appBarMode = Platform.OS === 'ios' ? 'center-aligned' : 'small';

const noticeSections: Record<ItemNotice['kind'], Section> = {
  report: 'reports',
  daily: 'reports',
  homework: 'reports',
  grade: 'grades',
  invoice: 'invoices',
};

export function HomeScreen(props: {
  user: ParentUser;
  controller: ParentController;
  notices: Notices;
  onSignOut: () => Promise<void>;
  preferences: Preferences;
  demo: boolean;
  /** A tapped alert led here. */
  fromAlert: boolean;
  server: Server;
  /** Only for an account that may choose. */
  onServer?: (server: Server) => void;
}) {
  const { t, language } = useStrings();
  const { colors, dark } = useBrandTheme();
  const { controller, notices } = props;
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot
  );
  const inbox = useSyncExternalStore(notices.subscribe, notices.getSnapshot);
  // The center may have shared or withdrawn something while the app was away,
  // and the parent may have changed the phone's settings.
  useReturnToApp(
    useCallback(() => {
      void controller.refreshOnReturn();
      void notices.refresh();
      void notices.syncPush();
    }, [controller, notices])
  );
  useEffect(() => void notices.setLanguage(language), [notices, language]);
  const [section, setSection] = useState<Section>(
    props.fromAlert ? 'notifications' : 'reports'
  );
  const [reportKind, setReportKind] = useState<ReportKind>('monthly');
  const [picking, setPicking] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { left, right } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const child = state.children.find(({ id }) => id === state.selectedChildId);
  const reading = section === 'notifications';
  const unread = unreadCount(inbox);
  useEffect(
    () =>
      notices.onTap(() => {
        notices.closeMessage();
        setSection('notifications');
      }),
    [notices]
  );
  const report = section === 'reports' ? state.opened : null;
  const daily = section === 'reports' ? state.openedDaily : null;
  const invoice = section === 'invoices' ? state.openedInvoice : null;
  const message = reading ? inbox.opened : null;
  const page = report
    ? { title: reportTitle(report, t, language), close: controller.closeReport }
    : daily
      ? { title: dailyTitle(daily, t, language), close: controller.closeDaily }
      : invoice
        ? {
            title: t(invoice.receipt ? 'receipt' : 'invoice'),
            close: controller.closeInvoice,
          }
        : message
          ? { title: t('announcement'), close: notices.closeMessage }
          : null;
  const close = useRef(page?.close);
  close.current = page?.close;
  const paged = page !== null;

  useEffect(() => {
    if (!paged) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close.current?.();
      return true;
    });
    return () => back.remove();
  }, [paged]);

  const openNotice = async (notice: ItemNotice) => {
    const { kind, childId, itemId } = notice;
    setSection(noticeSections[kind]);
    if (kind === 'report') setReportKind('monthly');
    if (kind === 'daily' || kind === 'homework') setReportKind('daily');
    await controller.showItem(kind, childId, itemId);
  };

  if (settingsOpen)
    return (
      <SettingsScreen
        preferences={props.preferences}
        demo={props.demo}
        account={props.user}
        server={props.server}
        onServer={props.onServer}
        onSignOut={props.onSignOut}
        onBack={() => setSettingsOpen(false)}
      />
    );

  return (
    <View style={[styles.fill, { backgroundColor: colors.surface }]}>
      <Appbar.Header mode={appBarMode}>
        {page ? (
          <Appbar.BackAction
            testID="closePage"
            accessibilityLabel={t('back')}
            onPress={page.close}
          />
        ) : (
          // As wide as the action opposite, so the logo stays centered.
          <View style={styles.balance} />
        )}
        <Appbar.Content
          // The bar has a fixed height; larger text would be cut off.
          titleMaxFontSizeMultiplier={1.3}
          color={colors.primary}
          title={
            page ? (
              page.title
            ) : (
              <Wordmark
                height={32}
                color={dark ? colors.onHero : colors.primary}
              />
            )
          }
        />
        <SettingsAction onPress={() => setSettingsOpen(true)} />
      </Appbar.Header>
      {/* Notifications are about every child. */}
      {child && !page && !reading ? (
        <ChildSwitcher
          child={child}
          onPress={
            state.children.length > 1 ? () => setPicking(true) : undefined
          }
        />
      ) : null}
      <View style={[styles.fill, { paddingLeft: left, paddingRight: right }]}>
        {reading ? (
          <>
            {/* Stays where it was scrolled to while a message is open. */}
            <View style={message ? styles.hidden : styles.fill}>
              <InboxScreen
                notices={notices}
                state={inbox}
                onOpen={(notice) => void openNotice(notice)}
                onSignOut={() => setConfirming(true)}
              />
            </View>
            {message ? (
              <MessageScreen
                key={message.notice.id}
                opened={message}
                onReload={notices.reloadMessage}
                onSignOut={() => setConfirming(true)}
              />
            ) : null}
          </>
        ) : (
          <HomeBody
            state={state}
            demo={props.demo}
            section={section}
            reportKind={reportKind}
            onReportKind={setReportKind}
            controller={controller}
            onSignOut={() => setConfirming(true)}
          />
        )}
      </View>
      <BottomNavigation.Bar
        navigationState={{
          index: sections.findIndex(({ key }) => key === section),
          routes: sections.map(({ key, icon }) => ({
            key,
            title: t(key),
            ...(key === 'notifications' && unread > 0
              ? {
                  accessibilityLabel: t('unreadNotifications', {
                    count: `${unread}`,
                  }),
                  // The badge has a fixed size, so large text leaves only a dot.
                  badge: fontScale > 1.3 || (unread > 9 ? '9+' : unread),
                }
              : { accessibilityLabel: t(key) }),
            focusedIcon: icon,
            testID: `tab-${key}`,
          })),
        }}
        onTabPress={({ route }) => {
          // A tab always leads to its list.
          controller.closeAll();
          notices.closeMessage();
          setSection(route.key as Section);
        }}
        activeIndicatorStyle={styles.indicator}
        style={{
          backgroundColor: colors.surface,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.outlineVariant,
        }}
      />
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

/** The deepest open page: homework, its lesson's day, or the report's month. */
function reportTitle(
  { summary, place }: OpenedReport,
  t: Translate,
  language: Language
) {
  if (place?.homework) return t('homework');
  if (place) return formatShortDay(place.lesson.date, language);
  return formatPeriod(summary.periodStart, summary.periodEnd, language);
}

const dailyTitle = (
  { report, homework }: OpenedDaily,
  t: Translate,
  language: Language
) => (homework ? t('homework') : formatShortDay(report.lesson.date, language));

function HomeBody(props: {
  state: ParentState;
  demo: boolean;
  section: Section;
  reportKind: ReportKind;
  onReportKind: (kind: ReportKind) => void;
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
  if (props.section === 'reports') {
    return (
      <ReportsBody
        state={state}
        controller={controller}
        kind={props.reportKind}
        onKind={props.onReportKind}
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  const { detail, openedInvoice } = state;
  if (props.section === 'invoices' && openedInvoice) {
    const child = state.children.find(({ id }) => id === state.selectedChildId);
    return (
      <InvoiceScreen
        opened={openedInvoice}
        childName={child ? childName(t, child) : ''}
        demo={props.demo}
        onReceipt={controller.showReceipt}
        onRetry={() =>
          void controller.openInvoice(
            openedInvoice.summary,
            openedInvoice.receipt
          )
        }
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (!detail) return <SkeletonList refresher={refresher} />;
  return props.section === 'invoices' ? (
    <InvoiceList
      detail={detail}
      onInvoice={(invoice) => void controller.openInvoice(invoice)}
      refresher={refresher}
    />
  ) : (
    <GradeList detail={detail} refresher={refresher} />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
  balance: { width: 48 },
  indicator: { borderRadius: 8 },
});
