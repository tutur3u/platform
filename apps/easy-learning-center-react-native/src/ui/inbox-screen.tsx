import { FlatList, Linking, StyleSheet, View } from 'react-native';
import { Button, Icon, Text } from 'react-native-paper';
import type { AnnouncementNotice, ItemNotice, Notice } from '../data/notices';
import { useStrings } from '../l10n/context';
import type { StringKey, Translate } from '../l10n/strings';
import { type Notices, type NoticesState, unreadCount } from '../state/notices';
import { formatMoment, formatMoney } from './format';
import type { IconName } from './icon';
import { Row, spoken } from './rows';
import {
  ErrorView,
  MessageView,
  SkeletonList,
  useRefresher,
} from './state-views';
import { useBrandTheme } from './theme';

const icons: Record<Notice['kind'], IconName> = {
  report: 'assignment',
  daily: 'today',
  homework: 'edit-note',
  grade: 'star-outline',
  invoice: 'receipt-long',
  announcement: 'campaign',
};

/** One and many, then the same for corrections. */
const titles: Record<
  ItemNotice['kind'],
  [StringKey, StringKey, StringKey, StringKey]
> = {
  report: [
    'noticeReport',
    'noticeReports',
    'noticeReportUpdated',
    'noticeReportsUpdated',
  ],
  daily: [
    'noticeDaily',
    'noticeDailies',
    'noticeDailyUpdated',
    'noticeDailiesUpdated',
  ],
  homework: [
    'noticeHomework',
    'noticeHomework',
    'noticeHomeworkUpdated',
    'noticeHomeworkUpdated',
  ],
  grade: [
    'noticeGrade',
    'noticeGrades',
    'noticeGradeUpdated',
    'noticeGradesUpdated',
  ],
  invoice: [
    'noticeInvoice',
    'noticeInvoices',
    'noticeInvoiceUpdated',
    'noticeInvoicesUpdated',
  ],
};

/** What the center shared or announced, newest first. */
export function InboxScreen(props: {
  notices: Notices;
  state: NoticesState;
  onOpen: (notice: ItemNotice) => void;
  onSignOut: () => void;
}) {
  const { t } = useStrings();
  const { notices, state } = props;
  const refresher = useRefresher(notices.refresh);
  const list = state.notices;
  if (state.status === 'failed') {
    return (
      <ErrorView
        failure={state.failure}
        onRetry={() => void notices.refresh()}
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (list.length === 0 && state.status !== 'ready') {
    return <SkeletonList refresher={refresher} />;
  }
  if (list.length === 0 && state.push !== 'ask' && state.push !== 'denied') {
    return (
      <MessageView
        icon="notifications-none"
        title={t('noNotices')}
        body={t('noNoticesBody')}
        refresher={refresher}
      />
    );
  }
  return (
    <FlatList
      testID="inbox"
      data={list}
      keyExtractor={({ id }) => id}
      refreshControl={refresher}
      ListHeaderComponent={
        <>
          <AlertsOffer notices={notices} state={state} />
          {unreadCount(state) > 0 ? (
            <Button
              testID="markAllRead"
              accessibilityLabel={t('markAllRead')}
              icon="done-all"
              onPress={() => void notices.markAllRead()}
              style={styles.markAll}
            >
              {t('markAllRead')}
            </Button>
          ) : null}
        </>
      }
      ListEmptyComponent={
        <Text variant="bodyLarge" style={styles.empty}>
          {t('noNoticesBody')}
        </Text>
      }
      renderItem={({ item }) => (
        <NoticeRow
          notice={item}
          onPress={() => {
            if (item.kind === 'announcement') {
              void notices.openMessage(item);
              return;
            }
            void notices.markRead([item.id]);
            props.onOpen(item);
          }}
        />
      )}
    />
  );
}

/** Offers alerts where the parent sees what they are for. */
function AlertsOffer(props: { notices: Notices; state: NoticesState }) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { push } = props.state;
  if (push !== 'ask' && push !== 'denied') return null;
  const ask = push === 'ask';
  return (
    <View
      style={[styles.alerts, { backgroundColor: colors.secondaryContainer }]}
    >
      <Text variant="titleMedium">{t('alertsTitle')}</Text>
      <Text variant="bodyMedium">{t(ask ? 'alertsBody' : 'alertsOff')}</Text>
      <Button
        testID="alerts"
        mode={ask ? 'contained' : 'outlined'}
        style={styles.alert}
        onPress={() => {
          if (ask) void props.notices.turnOnPush();
          else void Linking.openSettings().catch(() => undefined);
        }}
      >
        {t(ask ? 'alertsTurnOn' : 'openSettings')}
      </Button>
    </View>
  );
}

/** The server writes a file's place in the text in Vietnamese. */
const preview = ({ body, rich }: AnnouncementNotice, t: Translate) =>
  rich
    ? body
        .replace(/^\[Hình ảnh\]$/gmu, `[${t('image')}]`)
        .replace(/^\[Video\]$/gmu, `[${t('video')}]`)
    : body;

function useNoticeText(notice: Notice) {
  const { t, language } = useStrings();
  if (notice.kind === 'announcement') {
    return {
      title: notice.title,
      body: preview(notice, t),
      lead: t('announcement'),
    };
  }
  const { count, updated, amount, currency } = notice;
  const one = count === 1;
  const key = titles[notice.kind][
    (updated ? 2 : 0) + (one ? 0 : 1)
  ] as StringKey;
  const about =
    notice.kind === 'invoice'
      ? amount && currency && formatMoney(amount, currency, language)
      : notice.title;
  return {
    title: t(key, { count: `${count}` }),
    body: one ? about : null,
    lead: notice.childName,
  };
}

function NoticeRow(props: { notice: Notice; onPress: () => void }) {
  const { t, language } = useStrings();
  const { colors } = useBrandTheme();
  const { notice, onPress } = props;
  const { title, body, lead } = useNoticeText(notice);
  const when = formatMoment(notice.createdAt, language);
  const muted = { color: colors.onSurfaceVariant };
  return (
    <Row
      testID={`notice-${notice.id}`}
      label={spoken(!notice.read && t('unread'), title, lead, body, when)}
      onPress={onPress}
    >
      <View style={styles.row}>
        <Icon source={icons[notice.kind]} size={24} color={colors.primary} />
        <View style={styles.text}>
          <Text
            variant={notice.read ? 'bodyLarge' : 'titleMedium'}
            style={{ color: colors.primary }}
          >
            {title}
          </Text>
          {lead ? (
            <Text variant="bodyMedium" style={muted}>
              {lead}
            </Text>
          ) : null}
          {body ? (
            <Text
              variant="bodyMedium"
              numberOfLines={notice.kind === 'announcement' ? 3 : undefined}
            >
              {body}
            </Text>
          ) : null}
          <Text variant="bodySmall" style={muted}>
            {when}
          </Text>
        </View>
        {notice.read ? null : (
          <View style={[styles.dot, { backgroundColor: colors.accent }]} />
        )}
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  alerts: { gap: 8, padding: 16 },
  alert: { alignSelf: 'flex-start', marginTop: 4 },
  markAll: { alignSelf: 'flex-end', marginVertical: 4, marginRight: 4 },
  empty: { padding: 16 },
  row: { flexDirection: 'row', gap: 12 },
  text: { flex: 1, gap: 2 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 8 },
});
