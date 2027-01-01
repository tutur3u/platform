import React, { useState, useSyncExternalStore } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import type {
  CanaryAnswer,
  CanaryInvitation,
} from '../../data/canary-invitation-api';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../../l10n';
import type { CanaryController } from '../../state/canary-controller';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
} from '../../ui';
import { changeProblem } from '../requestMessages';
import { useBack } from '../shell/useBack';
import { useReload } from '../shell/useReload';
import { accountChangeProblem, accountGate } from './accountMessages';

const words = {
  conflict: 'canaryChanged',
  unconfirmed: 'canaryUnconfirmed',
  forbidden: 'taskRefused',
  gone: 'taskRefused',
} as const;
const labels: Record<CanaryAnswer, MessageKey> = {
  accept: 'canaryAccept',
  decline: 'canaryDecline',
  leave: 'canaryLeave',
};

/** The invitation to the test version of the Mac app, and the answer to it. */
export function CanaryPage({
  canary,
  invitationId,
  email,
  webBase,
  locale,
  onClose,
}: {
  readonly canary: CanaryController;
  /** The one that the person was told about. Null for whichever is open. */
  readonly invitationId: string | null;
  readonly email: string | null;
  /** The address of the website. */
  readonly webBase: string;
  readonly locale: Locale;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { load, failure, status, hidden, answering, problem, wait } =
    useSyncExternalStore(canary.subscribe, canary.getSnapshot);
  /** The invitation the person wants to leave. */
  const [leaving, setLeaving] = useState<CanaryInvitation | null>(null);
  useReload(canary.load, { onlyOnReturn: true });
  useBack(onClose);

  const openWeb = () => {
    const url = `${webBase.replace(/\/+$/, '')}/${locale}/account/canary`;
    Linking.openURL(url).catch(() => {});
  };
  const isCurrent = load === 'ready' && failure === null;
  const open = status?.invitation ?? null;
  // The page stays with the invitation that it showed first.
  const [boundId, setBoundId] = useState(invitationId);
  if (boundId === null && isCurrent && open) setBoundId(open.id);
  const isClosed = boundId !== null && open?.id !== boundId;
  const invitation = isClosed ? null : open;
  return (
    <Screen
      testID="canaryPage"
      title={m.canaryTitle}
      onBack={onClose}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        {...accountGate(
          // Without the feature there is nothing left to wait for.
          { load, failure, value: hidden ? true : status },
          () => void canary.load(),
          locale
        )}
      >
        <ScrollView
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            gap: theme.space['4'],
          }}
        >
          <View style={[styles.column, { gap: theme.space['4'] }]}>
            {/* A closed one cannot be answered again, and says so itself. */}
            {problem &&
            !(
              isClosed &&
              (problem === 'conflict' || problem === 'unconfirmed')
            ) ? (
              <Banner
                testID="canary-problem"
                tone={problem === 'offline' ? 'offline' : 'error'}
                title={
                  problem === 'rateLimited'
                    ? accountChangeProblem(
                        { failure: problem, retryAfter: wait },
                        locale
                      )
                    : changeProblem(problem, locale, words)
                }
              />
            ) : null}
            {hidden ? (
              <EmptyState
                icon="desktop-outline"
                title={m.canaryUnsupported}
                // The website refuses this account as well.
                {...(hidden === 'gone' && {
                  actionLabel: m.canaryOpenWeb,
                  onAction: openWeb,
                })}
              />
            ) : invitation ? (
              <Card>
                <InvitationText
                  invitation={invitation}
                  hasAccess={status?.access != null}
                  email={email}
                  locale={locale}
                />
                <View
                  style={{
                    gap: theme.space['2'],
                    paddingTop: theme.space['4'],
                  }}
                >
                  {invitation.answers.map((answer) => (
                    <Button
                      key={answer}
                      testID={`canary-${answer}`}
                      label={m[labels[answer]]}
                      variant={answer === 'accept' ? 'primary' : 'outline'}
                      loading={answering === answer}
                      disabled={
                        answering !== null || !isCurrent || wait !== null
                      }
                      onPress={() => {
                        if (answer === 'leave') setLeaving(invitation);
                        else void canary.answer(answer, invitation);
                      }}
                    />
                  ))}
                  {invitation.state === null ? (
                    <Button
                      testID="canary-web"
                      label={m.canaryOpenWeb}
                      variant="outline"
                      onPress={openWeb}
                    />
                  ) : null}
                </View>
              </Card>
            ) : isClosed ? (
              <EmptyState
                icon="mail-open-outline"
                title={m.canaryClosed}
                description={status?.access ? m.canaryActive : m.canaryNoneBody}
              />
            ) : status?.access ? (
              <EmptyState
                icon="desktop-outline"
                title={m.canaryHasAccess}
                description={m.canaryActive}
              />
            ) : (
              <EmptyState
                icon="mail-open-outline"
                title={m.canaryNoneTitle}
                description={m.canaryNoneBody}
              />
            )}
          </View>
        </ScrollView>
      </ScreenStateGate>
      <Dialog
        visible={leaving !== null}
        title={m.canaryLeaveTitle}
        description={m.canaryLeaveBody}
        confirmLabel={m.canaryLeave}
        cancelLabel={m.commonCancel}
        destructive
        confirmTestID="canary-leave-confirm"
        onCancel={() => setLeaving(null)}
        onConfirm={() => {
          setLeaving(null);
          if (leaving) void canary.answer('leave', leaving);
        }}
      />
    </Screen>
  );
}

function InvitationText({
  invitation: { state, respondBy, endsAt, available },
  hasAccess,
  email,
  locale,
}: {
  readonly invitation: CanaryInvitation;
  /** Only the server says so; an accepted invitation alone does not. */
  readonly hasAccess: boolean;
  readonly email: string | null;
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  // To the day and in UTC, so that every device and the website name the same.
  const day = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  });
  const dated = (text: string, date: Date) =>
    formatMessage(text, { date: day.format(date) });
  return (
    <View style={{ gap: theme.space['3'] }}>
      <Text variant="ui">
        {state === 'invited'
          ? m.canaryInvited
          : state === 'active'
            ? m.canaryAccepted
            : m.canaryUnknown}
      </Text>
      {available ? null : (
        <Banner testID="canary-paused" tone="warning" title={m.canaryPaused} />
      )}
      {state === 'invited' ? <Text>{m.canaryIntro}</Text> : null}
      {state === 'active' && hasAccess ? <Text>{m.canaryActive}</Text> : null}
      <Text>{m.canaryMacOnly}</Text>
      <View style={{ gap: theme.space['1'] }}>
        {email ? (
          <Text variant="body-sm" tone="muted">
            {`${m.settingsSignedInAs} ${email}`}
          </Text>
        ) : null}
        {state === 'invited' && respondBy ? (
          <Text variant="body-sm" tone="muted">
            {dated(m.canaryRespondBy, respondBy)}
          </Text>
        ) : null}
        <Text variant="body-sm" tone="muted">
          {dated(m.canaryEnds, endsAt)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: 560, alignSelf: 'center' },
});
