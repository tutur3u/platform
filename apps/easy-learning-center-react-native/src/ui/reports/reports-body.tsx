import { StyleSheet, View } from 'react-native';
import { SegmentedButtons } from 'react-native-paper';
import { useStrings } from '../../l10n/context';
import type {
  ParentController,
  ParentState,
} from '../../state/parent-controller';
import { HomeworkPage } from '../homework/homework-page';
import {
  ErrorView,
  MessageView,
  type Refresher,
  SkeletonList,
} from '../state-views';
import { DailyList } from './daily-list';
import { HomeworkScreen, LessonScreen } from './lesson-screen';
import { ReportList } from './report-list';
import { ReportScreen } from './report-screen';

export type ReportKind = 'monthly' | 'daily';

type Props = {
  state: ParentState;
  controller: ParentController;
  kind: ReportKind;
  onKind: (kind: ReportKind) => void;
  onSignOut: () => void;
  refresher: Refresher;
};

/** The Report tab: one list at a time, or the report opened from it. */
export function ReportsBody(props: Props) {
  const { t } = useStrings();
  const { state, controller, refresher } = props;
  const { opened, openedDaily, reports, reportsStatus } = state;
  if (opened) {
    return (
      <ReportScreen
        opened={opened}
        reports={reports}
        onLesson={controller.openLesson}
        onHomework={controller.openHomework}
        onRetry={() => void controller.openReport(opened.summary)}
        onSignOut={props.onSignOut}
        refresher={refresher}
      />
    );
  }
  if (openedDaily) {
    const { day, homework, report } = openedDaily;
    // The text is read again on every refresh.
    if (reportsStatus !== 'ready')
      return <SkeletonList refresher={refresher} />;
    if (homework === 'whole') {
      return (
        <HomeworkPage
          lesson={report.lesson}
          opened={day}
          onReload={controller.reloadDay}
          onSignOut={props.onSignOut}
        />
      );
    }
    return homework ? (
      <HomeworkScreen
        homework={homework}
        lesson={report.lesson}
        refresher={refresher}
      />
    ) : (
      <LessonScreen
        className={report.className}
        lesson={report.lesson}
        day={day?.status === 'ready' ? day.day : null}
        handIn={report.more}
        onHomework={controller.openDailyHomework}
        refresher={refresher}
      />
    );
  }
  const tabs = (['monthly', 'daily'] as const).map((kind) => ({
    value: kind,
    label: t(kind === 'monthly' ? 'monthlyReports' : 'dailyReports'),
    // Each label has one line; in Vietnamese both start with the same word.
    labelMaxFontSizeMultiplier: 1.5,
    testID: `reports-${kind}`,
  }));
  return (
    <View style={styles.fill}>
      <SegmentedButtons
        value={props.kind}
        onValueChange={(kind) => props.onKind(kind as ReportKind)}
        style={styles.switch}
        buttons={tabs}
      />
      <View style={styles.fill}>
        <Listed {...props} />
      </View>
    </View>
  );
}

function Listed({ state, controller, kind, onSignOut, refresher }: Props) {
  const { t } = useStrings();
  const { daily, reports, reportsStatus } = state;
  const monthly = kind === 'monthly';
  if (
    reportsStatus === 'failed' ||
    (reportsStatus === 'ready' && !monthly && !daily)
  ) {
    return (
      <ErrorView
        failure={state.reportsFailure ?? 'unavailable'}
        onRetry={controller.retryReports}
        onSignOut={onSignOut}
        refresher={refresher}
      />
    );
  }
  if (reportsStatus !== 'ready') return <SkeletonList refresher={refresher} />;
  if ((monthly ? reports : daily)?.length === 0) {
    return (
      <MessageView
        icon={monthly ? 'assignment' : 'today'}
        title={t(monthly ? 'noReports' : 'noDailyReports')}
        refresher={refresher}
      />
    );
  }
  return monthly ? (
    <ReportList
      reports={reports}
      onOpen={(report) => void controller.openReport(report)}
      refresher={refresher}
    />
  ) : (
    <DailyList
      reports={daily ?? []}
      onOpen={controller.openDaily}
      refresher={refresher}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  switch: { marginHorizontal: 16, marginVertical: 12 },
});
